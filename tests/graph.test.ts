// Tests for PUT-5 spec section K1-K6 (the technique graph, skill state, planner, placement, quiz and XP).
// The K2-K6 tests run on a small hand-built graph, so they do not depend on the shipped edges:
//   t-base -> t-mid -> t-top (algebra), t-nt and t-nt2 (number theory siblings), t-comb, and four flat techniques.
import { describe, expect, it } from "vitest";
import { bundledContentFiles } from "../src/bundledContent.ts";
import { ContentError, loadContent, resolveProblem, type Content } from "../src/content.ts";
import { plan } from "../src/plan.ts";
import { nextPlacementProblem, placementReport } from "../src/placement.ts";
import { buildQuiz, quizStatus } from "../src/quiz.ts";
import { replay } from "../src/replay.ts";
import { gradeOfScore } from "../src/skills.ts";
import type { Track } from "../src/rules.ts";
import type { Technique } from "../src/schema.ts";
import { xpOf } from "../src/xp.ts";
import { content as bundled, Log } from "./helpers.ts";

const tech = (id: string, tracks: Track[], prerequisites: string[], apply: string[], choose: string[]): Technique => ({
  id,
  name: id,
  trigger: "Notice the structure, then apply the technique.",
  tracks,
  prerequisites,
  level: 1,
  teach: { title: "AoPS Wiki", url: "https://artofproblemsolving.com/wiki/" },
  example: { title: "Kedlaya, Putnam solutions", url: "https://kskedlaya.org/putnam-archive/" },
  ladder: { apply, choose, combine: [], hidden: [] },
  sources: [],
});
const prob = (id: string, track: Track, techniques: string[], rating = 1250) =>
  resolveProblem({ id, source: "own", label: id, where: "test", kind: "answer", answer: "1", tracks: [track], level: 1, rating, techniques });
const many = (prefix: string, n: number, track: Track, techniques: string[], rating?: number) => Array.from({ length: n }, (_, i) => prob(`${prefix}-${i + 1}`, track, techniques, rating));

const flat: [string, Track][] = [["t-f1", "geometry"], ["t-f2", "geometry"], ["t-f3", "combinatorics"], ["t-f4", "number-theory"]];
function graph(): Content {
  const c = bundled();
  return {
    roadmap: c.roadmap,
    exams: [],
    techniques: [
      tech("t-base", ["algebra"], [], ["own-base-1", "own-base-2", "own-base-3"], ["own-qbase-1"]),
      tech("t-mid", ["algebra"], ["t-base"], ["own-mid-1", "own-mid-2"], ["own-qmid-1"]),
      tech("t-top", ["algebra"], ["t-mid"], [], []),
      tech("t-nt", ["number-theory"], [], ["own-nt-1", "own-nt-2"], ["own-qnt-1"]),
      tech("t-nt2", ["number-theory"], [], ["own-nt2-1", "own-nt2-2"], []),
      tech("t-comb", ["combinatorics"], [], ["own-comb-1", "own-comb-2"], ["own-qcomb-1"]),
      ...flat.map(([id, track]) => tech(id, [track], [], [], [])),
    ],
    problems: [
      ...many("own-base", 3, "algebra", ["t-base"]),
      ...many("own-mid", 3, "algebra", ["t-mid"], 1200),
      ...many("own-top", 3, "algebra", ["t-top"], 1200),
      ...many("own-nt", 3, "number-theory", ["t-nt"]),
      ...many("own-nt2", 2, "number-theory", ["t-nt2"]),
      ...many("own-comb", 3, "combinatorics", ["t-comb"]),
      ...flat.flatMap(([id, track]) => many(`own-${id.slice(2)}`, 3, track, [id])),
      prob("own-qbase-1", "algebra", ["t-base"]),
      prob("own-qmid-1", "algebra", ["t-mid"]),
      prob("own-qnt-1", "number-theory", ["t-nt"]),
      prob("own-qcomb-1", "combinatorics", ["t-comb"]),
    ],
  };
}
const st = (log: Log) => replay(log.events, graph());
const twice = (log: Log, id: string) => {
  log.attempt(`${id}-1`);
  log.attempt(`${id}-2`);
};

describe("K1: prerequisites in content", () => {
  const files = () => ({ ...bundledContentFiles() });
  const withTechniques = (yaml: string) => {
    const f = files();
    const k = Object.keys(f).find((x) => x.endsWith("techniques.yaml")) as string;
    f[k] = yaml;
    return f;
  };
  const errors = (f: Record<string, string>): string => {
    try {
      loadContent(f);
    } catch (e) {
      if (e instanceof ContentError) return e.problems.join("\n");
      throw e;
    }
    return "";
  };
  const t = (id: string, pre: string) => `  - id: ${id}\n    name: ${id}\n    trigger: "Notice the structure, then apply it."\n    tracks: [algebra]\n    level: 1\n    teach: {title: "AoPS Wiki", url: "https://artofproblemsolving.com/wiki/"}\n    example: {title: "Kedlaya, Putnam solutions", url: "https://kskedlaya.org/putnam-archive/"}\n    prerequisites: [${pre}]\n    ladder: {apply: [], choose: [], combine: [], hidden: []}\n`;

  it("defaults prerequisites to none and takes a technique with its two links", () => {
    const c = loadContent(bundledContentFiles());
    expect(c.techniques.every((x) => Array.isArray(x.prerequisites))).toBe(true);
    const y = "techniques:\n" + t("a", "") + t("b", "a");
    expect(errors(withTechniques(y))).not.toMatch(/techniques\.yaml/);
  });
  it("teaches no technique at a lower level than one of its prerequisites, so a lesson is never open before the lesson it builds on", () => {
    const c = loadContent(bundledContentFiles());
    const level = new Map(c.techniques.map((x) => [x.id, x.level]));
    const early = c.techniques.flatMap((x) => x.prerequisites.filter((q) => (level.get(q) ?? 0) > x.level).map((q) => `${x.id} (level ${x.level}) before ${q} (level ${level.get(q)})`));
    expect(early).toEqual([]);
  });
  it("fails to load on an unknown prerequisite id", () => {
    expect(errors(withTechniques("techniques:\n" + t("a", "ghost")))).toMatch(/a has unknown prerequisite "ghost"/);
  });
  it("fails to load on a cycle and names it, and on a technique that requires itself", () => {
    expect(errors(withTechniques("techniques:\n" + t("a", "c") + t("b", "a") + t("c", "b")))).toMatch(/prerequisite cycle a -> c -> b -> a/);
    expect(errors(withTechniques("techniques:\n" + t("a", "a")))).toMatch(/a lists itself as a prerequisite/);
  });
});

describe("K2: technique state and implicit prerequisite credit", () => {
  it("starts with roots ready and everything behind an unmastered prerequisite locked", () => {
    const s = st(new Log());
    expect(Object.fromEntries(Object.entries(s.skills).map(([k, v]) => [k, v.status]))).toMatchObject({ "t-base": "ready", "t-mid": "locked", "t-top": "locked", "t-nt": "ready" });
  });
  it("masters a technique after two correct attempts in a row and gives it a memory card due tomorrow", () => {
    const log = new Log();
    log.attempt("own-base-1");
    let s = st(log);
    expect(s.skills["t-base"]).toMatchObject({ status: "learning", streak: 1, uses: 1, taughtDay: "2026-12-07", cardId: null });
    log.attempt("own-base-2");
    s = st(log);
    expect(s.skills["t-base"]).toMatchObject({ status: "mastered", cardId: "technique-t-base", dueDay: "2026-12-08", lastSeen: "2026-12-07" });
    expect(s.cards["technique-t-base"]?.kind).toBe("technique");
    expect(s.skills["t-mid"]?.status).toBe("ready");
  });
  it("breaks the streak on a result under 0.6", () => {
    const log = new Log();
    log.attempt("own-base-1");
    log.attempt("own-base-2", { outcome: "partial" }); // 0.5
    log.attempt("own-base-3");
    expect(st(log).skills["t-base"]).toMatchObject({ status: "learning", streak: 1 });
  });
  it("grades the review from the score: 0.8 Good, 0.6 Hard, below Again", () => {
    expect([1, 0.8, 0.6, 0.4, 0.1].map(gradeOfScore)).toEqual([3, 3, 2, 1, 1]);
  });
  it("reviews an existing technique card when an attempt uses it", () => {
    const log = new Log();
    twice(log, "own-base");
    const before = st(log).cards["technique-t-base"];
    log.day("2026-12-08");
    log.attempt("own-base-3", { hints: [[1, 10]], minutes: 15 }); // 0.8: Good
    const after = st(log).cards["technique-t-base"];
    expect(after?.reviews).toBe((before?.reviews ?? 0) + 1);
    expect(after?.fsrs.reps).toBe((before?.fsrs.reps ?? 0) + 1);
  });
  it("credits a prerequisite half the score and pushes its card out of the credit window instead of reviewing it", () => {
    const log = new Log();
    twice(log, "own-base");
    expect(st(log).cards["technique-t-base"]?.dueDay).toBe("2026-12-08");
    log.attempt("own-mid-1");
    const s = st(log);
    expect(s.skills["t-base"]?.implicitCredit).toBeCloseTo(0.5, 10);
    expect(s.cards["technique-t-base"]).toMatchObject({ dueDay: "2026-12-14", reviews: 0 });
  });
  it("credits a deeper prerequisite less and does not push its card", () => {
    const log = new Log();
    twice(log, "own-base");
    twice(log, "own-mid");
    log.attempt("own-top-1");
    const s = st(log);
    expect(s.skills["t-mid"]?.implicitCredit).toBeCloseTo(0.5, 10);
    expect(s.skills["t-base"]?.implicitCredit).toBeCloseTo(0.5 + 0.5 + 0.25, 10); // two mid attempts, then the top attempt at depth 2
  });
});

describe("K3: the prerequisites-first planner", () => {
  it("offers a lesson for a ready technique before the frontier problem, with up to 5 ladder.apply problems", () => {
    const p = plan(st(new Log()), "2026-12-07");
    expect(p.items.map((i) => i.kind)).toEqual(["lesson", "frontier"]);
    expect(p.items[0]).toMatchObject({ techniqueIds: ["t-base"], problemIds: ["own-base-1", "own-base-2", "own-base-3"], reason: { code: "lesson" } });
  });
  it("never picks a frontier or stretch problem that uses a locked technique", () => {
    const log = new Log();
    const s = st(log);
    for (const day of ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]) {
      for (const i of plan(s, day).items) {
        if ((i.kind === "frontier" || i.kind === "stretch") && i.problemId) {
          expect((s.catalog[i.problemId]?.techniques ?? []).map((t) => s.skills[t]?.status)).not.toContain("locked");
          expect(i.problemId).not.toMatch(/own-(mid|top)/);
        }
      }
    }
  });
  it("lists a different problem as the frontier's alternate", () => {
    const f = plan(st(new Log()), "2026-12-07").items.find((i) => i.kind === "frontier");
    expect(f?.alternate?.problemId).toBeTruthy();
    expect(f?.alternate?.problemId).not.toBe(f?.problemId);
  });
  it("teaches no sibling of a technique taught the same day, then offers it the next day", () => {
    const log = new Log();
    for (const id of ["own-base", "own-mid", "own-comb"]) twice(log, id);
    twice(log, "own-nt"); // t-nt is taught today; t-nt2 shares its track
    log.settings({ dailyXpGoal: 90 }); // the 45-minute default day has no room left for a lesson beside the due reviews
    const lessonToday = plan(st(log), "2026-12-07").items.find((i) => i.kind === "lesson");
    expect(lessonToday).toBeUndefined();
    expect(plan(st(log), "2026-12-08").items.find((i) => i.kind === "lesson")?.techniqueIds).toEqual(["t-nt2"]);
  });
  it("puts due technique reviews after recall and before the lesson and frontier, at most 15 minutes mixed across tracks", () => {
    const log = new Log();
    for (const id of ["own-mid", "own-comb", "own-nt", "own-f1", "own-f2", "own-f3", "own-f4", "own-base"]) twice(log, id);
    const p = plan(st(log), "2026-12-09"); // sixteen attempts run past midnight, so the cards are first due on the 9th
    const review = p.items.find((i) => i.kind === "skill-review");
    expect(review?.minutes).toBe(15);
    expect(review?.techniqueIds).toHaveLength(5);
    const s = st(log);
        const tracks = (review?.techniqueIds ?? []).slice(0, 4).map((t) => s.content.techniques.find((x) => x.id === t)?.tracks[0]);
    expect(new Set(tracks).size).toBe(4);
    const order = p.items.map((i) => i.kind);
    expect(order.indexOf("skill-review")).toBeLessThan(order.indexOf("frontier"));
    expect(order.indexOf("recall") === -1 || order.indexOf("recall") < order.indexOf("skill-review")).toBe(true);
    // A mastered technique is reviewed as a problem here, never as a second flashcard in recall.
    const recall = p.items.find((i) => i.kind === "recall");
    expect(recall?.cardIds?.filter((c) => c.startsWith("technique-")) ?? []).toEqual([]);
  });
  it("after a knowledge miss schedules the weakest prerequisite first: an unmastered one as a lesson", () => {
    const log = new Log();
    twice(log, "own-base");
    log.attempt("own-top-1", { outcome: "partial", missType: "knowledge" });
    const p = plan(st(log), "2026-12-07");
    const kinds = p.items.map((i) => i.kind);
    expect(p.items[kinds.indexOf("lesson")]).toMatchObject({ techniqueIds: ["t-mid"], reason: { code: "prerequisite-gap" } });
    expect(kinds.indexOf("lesson")).toBeLessThan(kinds.indexOf("frontier"));
  });
  it("after a knowledge miss with every prerequisite mastered, reviews the one with the weakest memory", () => {
    const log = new Log();
    twice(log, "own-base");
    twice(log, "own-mid");
    log.attempt("own-top-1", { outcome: "partial", missType: "knowledge" });
    const s = st(log);
    const stability = (t: string) => s.cards[`technique-${t}`]?.fsrs.stability ?? 0;
    const expected = stability("t-base") <= stability("t-mid") ? "t-base" : "t-mid";
    const items = plan(s, "2026-12-07").items;
    const gap = items.find((i) => i.reason.code === "prerequisite-gap");
    expect(gap).toMatchObject({ kind: "skill-review", techniqueIds: [expected] });
    expect(items.map((i) => i.kind).indexOf("skill-review")).toBeLessThan(items.map((i) => i.kind).indexOf("frontier"));
  });
  it("keeps the plan unchanged when the content has no prerequisite edges", () => {
    const log = new Log();
    const flatContent = { ...graph(), techniques: graph().techniques.map((t) => ({ ...t, prerequisites: [] })) };
    const s = replay(log.events, flatContent);
    expect(plan(s, "2026-12-07").items.map((i) => i.kind)).toEqual(["frontier"]);
  });
});

describe("K4: placement over the graph", () => {
  const start = (log: Log, ids: string[]) => log.add("packet.started", { packetId: "place-1", kind: "placement", problemIds: ids });

  it("marks a solved problem's techniques and their prerequisites mastered, with later first reviews", () => {
    const log = new Log();
    start(log, ["own-mid-1", "own-nt-1"]);
    log.attempt("own-mid-1", { mode: "placement" });
    const s = st(log);
    expect(s.skills["t-mid"]).toMatchObject({ status: "mastered", dueDay: "2026-12-14" });
    expect(s.skills["t-base"]).toMatchObject({ status: "mastered", dueDay: "2026-12-21" });
    expect(s.skills["t-top"]?.status).toBe("ready");
    expect(placementReport(s)).toEqual({ mastered: ["t-base", "t-mid"], ready: ["t-top", "t-nt", "t-nt2", "t-comb", "t-f1", "t-f2", "t-f3", "t-f4"], gaps: [] });
  });
  it("after a miss picks the next problem from the nearest unmastered prerequisite and counts it in the placement", () => {
    const log = new Log();
    start(log, ["own-top-1", "own-nt-1"]);
    log.attempt("own-top-1", { mode: "placement", outcome: "read-solution" });
    let s = st(log);
    expect(placementReport(s).gaps).toEqual(["t-base", "t-mid", "t-top"]);
    const probe = nextPlacementProblem(s);
    expect(probe?.techniques).toEqual(["t-mid"]);
    log.attempt(probe?.id ?? "", { mode: "placement" });
    s = st(log);
    expect(s.placement.probeIds).toEqual([probe?.id]);
    expect(s.skills["t-mid"]?.status).toBe("mastered");
    expect(s.skills["t-base"]?.status).toBe("mastered");
    expect(placementReport(s).gaps).toEqual(["t-top"]);
    expect(nextPlacementProblem(s)).toBeUndefined();
  });
  it("does not count an unrelated placement-mode attempt", () => {
    const log = new Log();
    start(log, ["own-top-1", "own-nt-1"]);
    log.attempt("own-top-1", { mode: "placement", outcome: "read-solution" });
    log.attempt("own-comb-1", { mode: "placement" });
    expect(st(log).placement.probeIds).toEqual([]);
    expect(st(log).skills["t-comb"]?.status).toBe("learning");
  });
});

describe("K6: xpOf", () => {
  it("earns half a problem's working minutes without a journal and the full amount once it is saved", () => {
    const log = new Log();
    const a = log.attempt("own-nt-3", { minutes: 20 });
    expect(xpOf(st(log)).total).toBeCloseTo(10, 10);
    log.journal(a, "tag");
    expect(xpOf(st(log)).total).toBeCloseTo(20, 10);
  });
  it("caps working minutes at 1.5 times the planned minutes (30 for a level-1 problem)", () => {
    const log = new Log();
    const a = log.attempt("own-nt-3", { minutes: 90 });
    log.journal(a, "tag");
    expect(xpOf(st(log)).total).toBeCloseTo(30, 10);
  });
  it("gives a lesson, review or quiz attempt its minutes times its score", () => {
    const log = new Log();
    log.attempt("own-base-1", { minutes: 20, hints: [[2, 10]] }); // a lesson problem, score 0.6
    log.attempt("own-nt-3", { mode: "review", minutes: 10 }); // planned 3 minutes, capped at 4.5
    const s = st(log);
    expect(Object.values(s.attempts).map((a) => a.activity)).toEqual(["lesson", "review"]);
    expect(xpOf(s).total).toBeCloseTo(20 * 0.6 + 4.5, 10);
  });
  it("counts a flashcard grade as one minute times its rating share, and never removes XP for a miss", () => {
    const log = new Log();
    const a = log.attempt("own-nt-3", { minutes: 20, outcome: "read-solution", missType: "recognition" });
    const before = xpOf(st(log)).total;
    log.day("2026-12-09");
    log.add("review.graded", { cardId: Object.keys(st(log).cards)[0], rating: 1 });
    expect(a).toBeTruthy();
    expect(xpOf(st(log)).total).toBeCloseTo(before + 0.25, 10);
  });
  it("totals per program week, shows quiet weeks as 0, and sets the goal to seven days of the daily XP goal (a 5-hour week gives 50 a day)", () => {
    const log = new Log("2026-12-07"); // a Monday: week 1
    log.attempt("own-nt-3", { minutes: 20 });
    log.day("2026-12-28"); // week 4
    log.attempt("own-comb-3", { minutes: 20 });
    log.settings({ weeklyHours: 5 });
    const x = xpOf(st(log));
    expect(x.weeks.map((w) => [w.week, Math.round(w.xp)])).toEqual([[1, 10], [2, 0], [3, 0], [4, 10]]);
    expect(x.goal).toBe(350);
  });
});

describe("K5: a quiz every 150 XP", () => {
  /** Eight attempts with journals master four techniques: 8 x 20 = 160 XP on day one. */
  const earn = (log: Log, ids: string[]) => {
    for (const id of ids) {
      for (const n of [1, 2]) log.journal(log.attempt(`${id}-${n}`), `${id}-${n}`);
    }
  };
  const full = () => {
    const log = new Log();
    earn(log, ["own-base", "own-mid", "own-comb", "own-nt"]);
    return log;
  };

  it("is not due below 150 XP and is due at 150 or more", () => {
    const log = new Log();
    earn(log, ["own-base", "own-mid", "own-comb"]); // 120 XP
    expect(quizStatus(st(log))).toMatchObject({ due: false });
    expect(plan(st(log), "2026-12-08").items.some((i) => i.kind === "quiz")).toBe(false);
    const full4 = full();
    expect(quizStatus(st(full4)).xpSince).toBeCloseTo(160, 10);
    expect(quizStatus(st(full4)).due).toBe(true);
  });
  it("plans 4-5 ladder.choose problems over the techniques mastered since the last quiz, first after recall", () => {
    const p = plan(st(full()), "2026-12-08");
    const quiz = p.items.find((i) => i.kind === "quiz");
    expect(quiz).toMatchObject({ packetId: "quiz-1", minutes: 25 });
    // One problem per technique first (their ladder.choose problems), then the next unattempted one.
    expect(quiz?.problemIds).toHaveLength(5);
    expect(quiz?.problemIds).toEqual(expect.arrayContaining(["own-qbase-1", "own-qcomb-1", "own-qmid-1", "own-qnt-1"]));
    const kinds = p.items.map((i) => i.kind);
    expect(kinds.indexOf("quiz")).toBeLessThan(kinds.indexOf("frontier"));
    expect(buildQuiz(st(full()))?.techniqueIds.sort()).toEqual(["t-base", "t-comb", "t-mid", "t-nt"]);
  });
  it("makes a missed or hinted quiz problem a technique review the next day, and a retake is optional", () => {
    const log = full();
    log.day("2026-12-08");
    log.add("packet.started", { packetId: "quiz-1", kind: "timed", problemIds: ["own-qbase-1", "own-qmid-1", "own-qnt-1", "own-qcomb-1"] });
    log.attempt("own-qbase-1", { minutes: 5 });
    log.attempt("own-qmid-1", { minutes: 8, hints: [[1, 5]] }); // a hint: no credit as a pass
    log.attempt("own-qnt-1", { minutes: 5, outcome: "read-solution" });
    // own-qcomb-1 is never finished
    log.add("packet.finished", { packetId: "quiz-1" });
    const s = st(log);
    expect(Object.values(s.attempts).filter((a) => a.activity === "quiz")).toHaveLength(3);
    expect(s.quizzes[0]?.results).toEqual([
      { techniqueId: "t-base", passed: true },
      { techniqueId: "t-mid", passed: false },
      { techniqueId: "t-nt", passed: false },
      { techniqueId: "t-comb", passed: false },
    ]);
    expect(s.followups).toMatchObject([{ kind: "quiz-miss", techniqueIds: ["t-mid", "t-nt", "t-comb"], dueDay: "2026-12-09" }]);
    expect(plan(s, "2026-12-08").items.some((i) => i.kind === "skill-review" && i.reason.detail.includes("quiz"))).toBe(false);
    const review = plan(s, "2026-12-09").items.find((i) => i.kind === "skill-review");
    expect(review?.techniqueIds).toEqual(expect.arrayContaining(["t-mid", "t-nt", "t-comb"]));
    expect(plan(s, "2026-12-09").items.some((i) => i.kind === "quiz")).toBe(false);
    log.day("2026-12-09");
    log.attempt("own-qmid-1", { minutes: 5 });
    expect(st(log).followups[0]?.techniqueIds).toEqual(["t-nt", "t-comb"]);
  });
  it("keeps offering an unfinished quiz with only its open problems", () => {
    const log = full();
    log.add("packet.started", { packetId: "quiz-1", kind: "timed", problemIds: ["own-qbase-1", "own-qmid-1", "own-qnt-1", "own-qcomb-1"] });
    log.attempt("own-qbase-1", { minutes: 5 });
    const quiz = plan(st(log), "2026-12-15").items.find((i) => i.kind === "quiz");
    expect(quiz?.problemIds).toEqual(["own-qmid-1", "own-qnt-1", "own-qcomb-1"]);
  });
});
