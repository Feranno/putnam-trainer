import { describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { loadContent } from "../src/content.ts";
import { courseOf, focusOf } from "../src/course.ts";
import { examPerformance, examProblemScore } from "../src/exams.ts";
import type { Problem } from "../src/content.ts";
import { buildQuiz } from "../src/quiz.ts";
import { plan, sessionOpen } from "../src/plan.ts";
import { replay } from "../src/replay.ts";
import {
  CONTEST_MINUTES,
  HATS,
  LEVELS,
  PROOF_GATE_LEVEL,
  hatPassPerformance,
  hintUnlockMinutes,
  levelOfRating,
  levelPassRating,
  levelWindow,
  priorRating,
  problemMinutes,
  solutionUnlockMinutes,
} from "../src/rules.ts";
import { settingsSchema } from "../src/schema.ts";
import type { State } from "../src/state.ts";
import { slotDifficulty } from "./examFixture.ts";
import { Log, content } from "./helpers.ts";
import { bundledContent } from "../src/bundledContent.ts";
import { readFileSync } from "node:fs";

const node = (s: State, track: string, level: number) => {
  const n = s.nodes.find((x) => x.track === track && x.level === level);
  if (!n) throw new Error(`no node ${track} ${level}`);
  return n;
};

// Level windows. Source: PUT-23's approved plan, kernel: "window of level n is 925+150(n-1) to 1075+150(n-1); a level
// passes at its window top plus 5 solves; a problem's level is the window holding its prior and load rejects a mismatch".
describe("level windows", () => {
  it("runs nine windows 150 wide, from 925-1075 to 2125-2275", () => {
    expect(LEVELS).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(levelWindow(1)).toEqual([925, 1075]);
    expect(levelWindow(2)).toEqual([1075, 1225]);
    expect(levelWindow(5)).toEqual([1525, 1675]);
    expect(levelWindow(9)).toEqual([2125, 2275]);
  });

  it("places a prior in its window, an edge in the level above, and nothing outside 925-2275", () => {
    expect(levelOfRating(924.9)).toBeUndefined();
    expect(levelOfRating(925)).toBe(1);
    expect(levelOfRating(1074.9)).toBe(1);
    expect(levelOfRating(1075)).toBe(2);
    expect(levelOfRating(priorRating(5))).toBe(5); // AoPS difficulty n sits in the middle of level n
    expect(levelOfRating(2275)).toBe(9);
    expect(levelOfRating(2275.1)).toBeUndefined();
  });

  it("passes a level at the top of its window: 1075 at L1 up to 2275 at L9", () => {
    expect(LEVELS.map(levelPassRating)).toEqual([1075, 1225, 1375, 1525, 1675, 1825, 1975, 2125, 2275]);
    expect(content().roadmap.levels.map((l) => l.threshold)).toEqual(LEVELS.map(levelPassRating));
  });

  it("holds a node at unlocked with five solves until the rating reaches 1075, then passes it", () => {
    const log = new Log().settings({ experience: "none" });
    const ids = Array.from({ length: 12 }, (_, i) => `own-edge-${i + 1}`);
    for (const id of ids) log.addProblem({ id, label: id, tracks: ["algebra"], level: 1, rating: 1075 });
    let heldAtFive = false;
    for (const [i, id] of ids.entries()) {
      // The first five solves use two hints, so they score 0.6 and leave the rating short of 1075.
      log.attempt(id, i < 5 ? { hints: [[1, 10], [2, 11]], minutes: 15 } : { minutes: 15 });
      const s = log.state();
      const n = node(s, "algebra", 1);
      expect(n.status === "passed").toBe(n.solves >= 5 && s.ratings.algebra.rating >= 1075);
      if (n.solves >= 5 && n.status === "unlocked") heldAtFive = true;
    }
    expect(heldAtFive).toBe(true);
    expect(node(log.state(), "algebra", 1).status).toBe("passed");
  });

  const contentWith = (problem: Record<string, unknown>): string[] => {
    const files = Object.fromEntries(
      ["roadmap.yaml", "techniques.yaml", "problems/own.yaml", "problems/putnam.yaml"].map((n) => [`/content/${n}`, readFileSync(new URL(`./fixtures/engine-content/${n}`, import.meta.url), "utf8")]),
    );
    files["/content/problems/extra.yaml"] = stringify({ source: "own", problems: [{ source: "own", where: "test", kind: "answer", answer: "1", tracks: ["algebra"], ...problem }] });
    try {
      loadContent(files);
      return [];
    } catch (e) {
      return (e as { problems: string[] }).problems;
    }
  };

  it("rejects a problem whose level's window does not hold its prior, and accepts one on a shared edge at either level", () => {
    expect(contentWith({ id: "own-win-1", label: "x", level: 2, rating: 1000 }).join()).toContain("own-win-1: prior 1000 is outside level 2's window 1075-1225");
    expect(contentWith({ id: "own-win-2", label: "x", level: 1, rating: 1075 })).toEqual([]);
    expect(contentWith({ id: "own-win-3", label: "x", level: 2, rating: 1075 })).toEqual([]);
    expect(contentWith({ id: "own-win-4", label: "x", level: 9, rating: 2300 }).join()).toContain("own-win-4: prior 2300 is outside level 9's window 2125-2275");
  });

  it("keeps every shipped problem inside its level's window and every level row at its window top", () => {
    const shipped = loadContent(
      Object.fromEntries(Object.entries(import.meta.glob("../content/**/*.yaml", { query: "?raw", import: "default", eager: true }) as Record<string, string>).filter(([k]) => !k.includes("/private/"))),
    );
    expect(shipped.problems.length).toBeGreaterThan(700);
    expect(shipped.roadmap.nodes.filter((n) => !n.absent)).toHaveLength(46);
    expect(shipped.roadmap.levels.map((l) => l.contest)).toEqual(["AMC 8 #1-15", "AMC 10 #6-20", "AIME 1-5", "AIME 6-9", "AIME 10-12", "AIME 13-15", "Putnam slots 1-2", "Putnam slots 3-4", "Putnam slots 5-6"]);
  });
});

// Source: kernel spec, "Start: settings.changed {experience: none|some}".
describe("the start", () => {
  it("starts a beginner's four core tracks at 1000 with L1 open, no placement and analysis and linear algebra absent below L5", () => {
    const s = new Log().settings({ experience: "none" }).state();
    for (const t of ["algebra", "number-theory", "combinatorics", "geometry"] as const) {
      expect(s.ratings[t].rating).toBe(1000);
      expect(node(s, t, 1).status).toBe("unlocked");
      expect(node(s, t, 2).status).toBe("locked");
    }
    for (const t of ["analysis", "linear-algebra"] as const) {
      for (const l of [1, 2, 3, 4]) expect(node(s, t, l).status).toBe("absent");
      expect(node(s, t, 5).status).toBe("locked");
      expect(node(s, t, 5).blockedBy).toBe("core-level-5");
    }
    expect(plan(s, "2026-12-07").notices.join(" ")).not.toContain("Placement");
    expect(s.placement.done).toBe(false);
  });

  it("keeps the placement start and 1300 for a learner with experience, or who never answered", () => {
    const some = new Log().settings({ experience: "some" }).state();
    expect(some.ratings.algebra.rating).toBe(1300);
    expect(plan(some, "2026-12-07").notices.join(" ")).toContain("Placement has not started");
    expect(new Log().state().ratings.algebra.rating).toBe(1300);
  });

  it("lets settings.startRatings override the beginner's 1000, in either order", () => {
    const a = new Log().settings({ experience: "none" }).settings({ startRatings: { algebra: 1100 } }).state();
    const b = new Log().settings({ startRatings: { algebra: 1100 } }).settings({ experience: "none" }).state();
    expect(a.ratings.algebra.rating).toBe(1100);
    expect(b.ratings.algebra.rating).toBe(1100);
    expect(b.ratings["number-theory"].rating).toBe(1000);
  });

  it("opens analysis and linear algebra at L5 with any core L5 node, lifting a rating below 1600 and leaving a higher one", () => {
    const before = new Log().settings({ experience: "none" }).settings({ startRatings: { "linear-algebra": 1800 } }).state();
    expect(node(before, "analysis", 5).status).toBe("locked");
    const s = new Log().settings({ experience: "none" }).settings({ startRatings: { "linear-algebra": 1800 } }).placeAt(5, ["geometry"]).state();
    expect(node(s, "geometry", 5).status).toBe("unlocked");
    expect(node(s, "analysis", 5).status).toBe("unlocked");
    expect(node(s, "linear-algebra", 5).status).toBe("unlocked");
    expect(s.ratings.analysis.rating).toBe(1600);
    expect(s.ratings["linear-algebra"].rating).toBe(1800);
    expect(node(s, "analysis", 6).status).toBe("locked");
  });
});

// Source: kernel spec, "Gates": hats at L2/L4/L6/L8, the proof gate at L7, "nodes opened by placement stay open without hats".
describe("gates", () => {
  const solveAll = (log: Log, track: string, level: number, n: number, tag = ""): void => {
    for (let i = 1; i <= n; i++) {
      const id = `own-gate-${track}-${level}${tag}-${i}`;
      log.addProblem({ id, label: id, tracks: [track], level, rating: priorRating(level) });
      log.attempt(id, { minutes: 15 });
    }
  };
  const passLevelOne = (log: Log): void => {
    for (const t of ["algebra", "number-theory", "combinatorics"]) solveAll(log, t, 1, 5);
  };

  it("keeps L2 locked behind the Genin hat after three solves in L1, naming the hat", () => {
    const log = new Log().settings({ experience: "none" });
    solveAll(log, "algebra", 1, 3);
    const n = node(log.state(), "algebra", 2);
    expect(node(log.state(), "algebra", 1).solves).toBe(3);
    expect(n.status).toBe("locked");
    expect(n.blockedBy).toBe("hat");
  });

  it("offers the Genin exam once three of four core tracks pass L1, first in the plan and outside the day's minutes", () => {
    const log = new Log().settings({ experience: "none" });
    for (const t of ["algebra", "number-theory"]) solveAll(log, t, 1, 5);
    expect(plan(log.state(), "2026-12-08").items.some((i) => i.kind === "exam")).toBe(false);
    solveAll(log, "combinatorics", 1, 5);
    const p = plan(log.state(), "2026-12-08");
    expect(p.items[0]).toMatchObject({ kind: "exam", hat: "genin", optional: true, reason: { code: "exam" } });
    expect(p.items[0]?.minutes).toBe(40);
    expect(p.items.filter((i) => !i.optional).reduce((n, i) => n + i.minutes, 0)).toBeLessThanOrEqual(p.dayMinutes + 45);
  });

  it("opens L2 and its follow-on solves only when the exam is passed, and gives the hat to that exam alone", () => {
    const log = new Log().settings({ experience: "none" });
    passLevelOne(log);
    expect(log.state().ranks).toEqual([]);
    log.exam("genin");
    const s = log.state();
    expect(s.ranks).toHaveLength(1);
    expect(s.ranks[0]).toMatchObject({ hat: "genin", performance: 3500 });
    expect(node(s, "algebra", 2).status).toBe("unlocked");
    expect(node(s, "geometry", 2).status).toBe("locked"); // no solves yet in geometry's L1 node
    expect(node(s, "geometry", 2).blockedBy).toBe("left-node");
  });

  it("does not grant a hat for a placement or a start rating, and opens placed nodes without one", () => {
    const s = new Log().settings({ experience: "some" }).placeAt(2).state();
    expect(s.ranks).toEqual([]);
    expect(node(s, "algebra", 2).status).toBe("unlocked");
    expect(node(s, "algebra", 3).status).toBe("locked");
  });

  it("opens L3 by solves after a placement at L2, and keeps L4 behind the Chunin hat", () => {
    const log = new Log().settings({ experience: "some" }).placeAt(2);
    solveAll(log, "algebra", 2, 3);
    expect(node(log.state(), "algebra", 3).status).toBe("unlocked");
    solveAll(log, "algebra", 3, 3);
    const s = log.state();
    expect(node(s, "algebra", 4).status).toBe("locked");
    expect(node(s, "algebra", 4).blockedBy).toBe("hat");
  });

  it("keeps L7 behind the proof gate at level 7, then opens it on the fourth proof graded 8", () => {
    expect(PROOF_GATE_LEVEL).toBe(7);
    const log = new Log().settings({ experience: "some" }).placeAt(6);
    solveAll(log, "algebra", 6, 3);
    const locked = node(log.state(), "algebra", 7);
    expect(locked.status).toBe("locked");
    expect(locked.blockedBy).toBe("proof-gate");
    log.openProofGate();
    expect(node(log.state(), "algebra", 7).status).toBe("unlocked");
  });

  it("opens L7 with no hat once the proof gate is open, and keeps L8 behind the Kage hat", () => {
    const log = new Log().settings({ experience: "some" }).placeAt(6).openProofGate();
    solveAll(log, "algebra", 6, 3);
    solveAll(log, "algebra", 7, 3);
    const s = log.state();
    expect(node(s, "algebra", 7).status).toBe("unlocked");
    expect(node(s, "algebra", 8).status).toBe("locked");
    expect(node(s, "algebra", 8).blockedBy).toBe("hat");
  });
});

// Source: kernel spec, "Exam scoring" and "Exam events".
describe("exams", () => {
  const amc8Priors = Array.from({ length: 25 }, (_, i) => priorRating(slotDifficulty("amc8", i + 1)));

  it("finds the rating whose expected score equals the score: 12 of 25 on an AMC 8 at its slot priors is about 1075", () => {
    const scores = Array.from({ length: 25 }, (_, i) => (i < 12 ? 1 : 0));
    expect(examPerformance(amc8Priors, scores)).toBeGreaterThan(1065);
    expect(examPerformance(amc8Priors, scores)).toBeLessThan(1080);
  });

  it("puts a perfect paper at the top of the range and a blank one at the bottom", () => {
    expect(examPerformance(amc8Priors, amc8Priors.map(() => 1))).toBe(3500);
    expect(examPerformance(amc8Priors, amc8Priors.map(() => 0))).toBe(500);
  });

  it("passes each hat at the floor of the level it opens: 1075, 1375, 1675, 1975", () => {
    expect(HATS.map(hatPassPerformance)).toEqual([1075, 1375, 1675, 1975]);
  });

  it("fails an AMC 8 with 12 right (about 1071) and passes one with 13 right, writing the hat only on the pass", () => {
    const log = new Log().placeAt(2);
    const failed = log.exam("genin", 12);
    let s = log.state();
    expect(s.packets[failed]?.result).toMatchObject({ score: 12, max: 25, passed: false });
    expect(s.packets[failed]?.result?.performance).toBeLessThan(1075);
    expect(s.ranks).toEqual([]);
    log.day("2026-12-20");
    const passed = log.exam("genin", 13);
    s = log.state();
    expect(s.packets[passed]?.result).toMatchObject({ score: 13, passed: true });
    expect(s.packets[passed]?.result?.performance).toBeGreaterThanOrEqual(1075);
    expect(s.ranks.map((r) => r.hat)).toEqual(["genin"]);
  });

  it("scores a proof by its self-grade over 10 and every Putnam problem at its slot", () => {
    const log = new Log().placeAt(8);
    const id = log.exam("kage", 12);
    const r = log.state().packets[id]?.result;
    expect(r).toMatchObject({ score: 12, max: 12, passed: true });
    const proof = content().exams.find((p) => p.id === "exam-putnam-a")?.problemIds[0] as string;
    const problem = log.state().catalog[proof] as Problem;
    expect(problem.kind).toBe("proof");
    expect(examProblemScore(problem, "partial", 7, false)).toBeCloseTo(0.7, 9);
    expect(examProblemScore(problem, "solved", undefined, false)).toBe(0);
    expect(examProblemScore(problem, "solved", 7, true)).toBe(0);
  });

  it("makes a retake wait 7 days from the last exam start and uses the unused paper first, then the oldest", () => {
    const log = new Log().placeAt(2);
    const first = log.exam("genin", 0);
    log.day("2026-12-12");
    log.exam("genin", 0);
    let s = log.state();
    expect(s.issues.map((i) => i.code)).toContain("exam-invalid");
    expect(s.packets[first]?.paperId).toBe("exam-amc8-a");
    expect(Object.values(s.packets).filter((p) => p.kind === "exam")).toHaveLength(1);
    log.day("2026-12-14");
    const second = log.exam("genin", 0);
    s = log.state();
    expect(s.packets[second]?.paperId).toBe("exam-amc8-b");
    log.day("2026-12-21");
    const third = log.exam("genin", 0);
    expect(log.state().packets[third]?.paperId).toBe("exam-amc8-a");
  });

  it("scores work after the sitting's time as 0, and refuses a hint during an exam", () => {
    const log = new Log().placeAt(2);
    const packetId = "exam-late";
    const paper = content().exams.find((p) => p.id === "exam-amc8-a");
    expect(paper?.minutes).toBe(CONTEST_MINUTES.amc8);
    log.add("packet.started", { packetId, kind: "exam", hat: "genin", paperId: "exam-amc8-a", problemIds: paper?.problemIds });
    const early = log.add("attempt.started", { problemId: paper?.problemIds[0], mode: "exam" });
    log.tick(5);
    log.add("hint.revealed", { attemptId: early, level: 1 });
    log.add("attempt.finished", { attemptId: early, outcome: "solved" });
    const late = log.add("attempt.started", { problemId: paper?.problemIds[1], mode: "exam" });
    log.tick(41);
    log.add("attempt.finished", { attemptId: late, outcome: "solved" });
    const s = log.state();
    expect(s.attempts[early]).toMatchObject({ hints: 0, score: 1 });
    expect(s.issues.map((i) => i.code)).toContain("hint-in-exam");
    expect(s.attempts[late]).toMatchObject({ late: true, score: 0 });
  });

  it("refuses a second answer to an exam problem and a paper other than the one the retake rule picks", () => {
    const log = new Log().placeAt(2);
    const paper = content().exams.find((p) => p.id === "exam-amc8-a");
    log.add("packet.started", { packetId: "exam-once", kind: "exam", hat: "genin", paperId: "exam-amc8-a", problemIds: paper?.problemIds });
    const first = log.add("attempt.started", { problemId: paper?.problemIds[0], mode: "exam" });
    log.tick(1);
    log.add("attempt.finished", { attemptId: first, outcome: "partial" });
    const again = log.add("attempt.started", { problemId: paper?.problemIds[0], mode: "exam" });
    const open = log.add("attempt.started", { problemId: paper?.problemIds[1], mode: "exam" });
    const overlap = log.add("attempt.started", { problemId: paper?.problemIds[1], mode: "exam" });
    const s = log.state();
    expect(s.attempts[again]).toBeUndefined();
    expect(s.attempts[open]).toBeDefined();
    expect(s.attempts[overlap]).toBeUndefined();
    expect(s.issues.filter((i) => i.code === "exam-invalid")).toHaveLength(2);
    const other = new Log().placeAt(2);
    const b = content().exams.find((p) => p.id === "exam-amc8-b");
    other.add("packet.started", { packetId: "exam-b", kind: "exam", hat: "genin", paperId: "exam-amc8-b", problemIds: b?.problemIds });
    expect(other.state().packets["exam-b"]).toBeUndefined();
    expect(other.state().issues.map((i) => i.code)).toContain("exam-invalid");
  });

  // Source: PUT-23's exam rule, "exam problems never enter practice", and its old-log rule: an attempt written before the problem became an exam
  // problem is history and keeps its credit, so only an attempt after an exam packet holds the problem is refused.
  it("keeps exam problems out of practice once an exam holds them, and out of every plan pick", () => {
    const paper = content().exams[0];
    const id = paper?.problemIds[0] ?? "";
    const before = new Log().settings({ experience: "none" });
    before.attempt(id, { minutes: 5 });
    expect(before.state().attemptOrder).toHaveLength(1);
    expect(before.state().issues).toEqual([]);
    const after = new Log().placeAt(2);
    after.exam("genin", 25);
    after.attempt(id, { minutes: 5 });
    const s = after.state();
    expect(s.issues.map((i) => i.code)).toContain("exam-attempt-outside-exam");
    expect((s.byProblem[id] ?? []).filter((a) => s.attempts[a]?.activity !== "exam")).toEqual([]);
    const items = plan(new Log().placeAt(8).state(), "2026-12-08").items.filter((i) => i.problemId);
    for (const i of items) expect(s.catalog[i.problemId ?? ""]?.exam).toBeUndefined();
  });

  it("moves a track's rating by each exam attempt, like any scored attempt", () => {
    const log = new Log().placeAt(2);
    const before = log.state().ratings.algebra.rating;
    log.exam("genin", 25);
    expect(log.state().ratings.algebra.rating).toBeGreaterThan(before);
  });

  it("takes a Putnam in two 180-minute halves or four 90-minute sittings, and marks work past a sitting late", () => {
    const log = new Log().placeAt(8);
    const paper = content().exams.find((p) => p.id === "exam-putnam-a");
    const packetId = "exam-putnam";
    log.add("packet.started", { packetId, kind: "exam", hat: "kage", paperId: "exam-putnam-a", problemIds: paper?.problemIds });
    const solve = (i: number, minutes: number): string => {
      const id = log.add("attempt.started", { problemId: paper?.problemIds[i], mode: "exam" });
      log.tick(minutes);
      log.add("attempt.finished", { attemptId: id, outcome: "solved", selfGrade: 10 });
      return id;
    };
    const a = solve(0, 100); // 100 minutes on the first quarter: past its 90, so the half is one 180-minute sitting
    const b = solve(1, 70);
    log.day("2026-12-09");
    const c = solve(3, 40); // the half's second quarter a day later: past the 180 minutes, and the half is not in quarters
    const d = solve(4, 40);
    log.day("2026-12-10");
    const e = solve(6, 100); // the second half is one 180-minute sitting here, 100 of its minutes
    const e2 = solve(7, 70);
    const e3 = solve(8, 5); // began 170 minutes in and ends at 175: inside the 180
    const g = solve(9, 40); // began 175 minutes in, so the half is one sitting and 215 minutes is late, though a quarter's 90 would have held
    const f = solve(2, 10); // first quarter again a day after its sitting ended: late
    const s = log.state();
    expect([a, b, e, e2, e3].map((id) => s.attempts[id]?.late)).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect([c, d, g, f].map((id) => [s.attempts[id]?.late, s.attempts[id]?.score])).toEqual([[true, 0], [true, 0], [true, 0], [true, 0]]);
  });

  it("keeps quarter sittings when the half's first start past 180 minutes comes before its first over-90 answer", () => {
    const log = new Log().placeAt(8);
    const paper = content().exams.find((p) => p.id === "exam-putnam-a");
    log.add("packet.started", { packetId: "exam-open", kind: "exam", hat: "kage", paperId: "exam-putnam-a", problemIds: paper?.problemIds });
    const begin = (i: number): string => log.add("attempt.started", { problemId: paper?.problemIds[i], mode: "exam" });
    const end = (id: string, minutes: number): string => {
      log.tick(minutes);
      return log.add("attempt.finished", { attemptId: id, outcome: "solved", selfGrade: 10 });
    };
    end(begin(0), 40);
    end(begin(1), 40);
    const open = begin(2); // left open past the first quarter's 90 minutes
    log.day("2026-12-09");
    const q2a = begin(3); // begins past the half's 180 minutes, before any answer ended past its 90
    end(q2a, 40);
    end(open, 5); // ends the next day: late
    const q2b = begin(4);
    end(q2b, 40);
    const s = log.state();
    expect(s.attempts[open]).toMatchObject({ late: true, score: 0 });
    expect([q2a, q2b].map((id) => s.attempts[id]?.late)).toEqual([undefined, undefined]);
  });

  it("takes a Putnam half as four 90-minute sittings when each quarter ends inside its 90 minutes", () => {
    const log = new Log().placeAt(8);
    const paper = content().exams.find((p) => p.id === "exam-putnam-a");
    log.add("packet.started", { packetId: "exam-q", kind: "exam", hat: "kage", paperId: "exam-putnam-a", problemIds: paper?.problemIds });
    const solve = (i: number, minutes: number): string => {
      const id = log.add("attempt.started", { problemId: paper?.problemIds[i], mode: "exam" });
      log.tick(minutes);
      log.add("attempt.finished", { attemptId: id, outcome: "solved", selfGrade: 10 });
      return id;
    };
    const first = [solve(0, 40), solve(1, 40), solve(2, 5)];
    log.day("2026-12-09");
    const second = [solve(3, 40), solve(4, 40), solve(5, 100)];
    const s = log.state();
    expect([...first, ...second.slice(0, 2)].map((id) => s.attempts[id]?.late)).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect(s.attempts[second[2] as string]).toMatchObject({ late: true, score: 0 });
  });
});

// Source: the captain's words, "the skills tree needs to be locked if not there yet".
describe("quizzes keep to open levels", () => {
  it("draws a quiz only from problems whose level node is open on one of their tracks", () => {
    const log = new Log().settings({ experience: "none" });
    for (let i = 1; i <= 3; i++) {
      log.addProblem({ id: `own-quiz-seed-${i}`, label: "seed", tracks: ["combinatorics"], level: 1, rating: 1000, techniques: ["parity"] });
      log.attempt(`own-quiz-seed-${i}`, { minutes: 10, idea: 2 });
    }
    for (let i = 1; i <= 4; i++) {
      log.addProblem({ id: `own-quiz-low-${i}`, label: "low", tracks: ["combinatorics"], level: 1, rating: 1000 + i, techniques: ["parity"] });
      log.addProblem({ id: `own-quiz-high-${i}`, label: "high", tracks: ["combinatorics"], level: 9, rating: 2200 + i, techniques: ["parity"] });
    }
    const s = log.state();
    expect(s.skills.parity?.status).toBe("mastered");
    const quiz = buildQuiz(s);
    expect(quiz?.problemIds.length).toBeGreaterThanOrEqual(4);
    for (const id of quiz?.problemIds ?? []) expect(s.catalog[id]?.level, id).toBe(1);
  });
});

// Source: kernel spec, "Techniques: ready needs prerequisites mastered and the node unlocked or passed".
describe("technique locking by level", () => {
  it("locks a technique whose node is closed, readies it when its level opens, and leaves level-1 techniques ready", () => {
    const beginner = new Log().settings({ experience: "none" }).state();
    expect(beginner.skills.parity?.status).toBe("ready");
    expect(beginner.skills.vieta?.status).toBe("locked");
    const placed = new Log().settings({ experience: "some" }).placeAt(2).state();
    expect(placed.skills.vieta?.status).toBe("ready");
  });

  it("keeps a learning technique learning when its node is open, and a technique above the placement locked", () => {
    const log = new Log().settings({ experience: "some" }).placeAt(2);
    log.attempt("own-alg-01", { minutes: 10 });
    const s = log.state();
    expect(s.skills.vieta?.status).toBe("learning");
    expect(s.skills["p-adic-valuation"]?.status).toBe("locked");
  });
});

// Source: kernel spec, "Timing" and "the weekly session needs week 8 and an open L7 node".
describe("timing and the session gate", () => {
  it("gives hints after 10, 15 and 30 minutes, the solution at twice that, and plans 20, 30 and 45 minutes by band", () => {
    expect(LEVELS.map(hintUnlockMinutes)).toEqual([10, 10, 10, 15, 15, 15, 30, 30, 30]);
    expect(LEVELS.map(solutionUnlockMinutes)).toEqual([20, 20, 20, 30, 30, 30, 60, 60, 60]);
    expect(LEVELS.map(problemMinutes)).toEqual([20, 20, 20, 30, 30, 30, 45, 45, 45]);
  });

  const putnamHalf = (log: Log): Log => {
    for (let slot = 1; slot <= 6; slot++) {
      log.addProblem({ id: `putnam-2020-a${slot}`, source: "putnam", label: `Putnam 2020 A${slot}`, kind: "proof", tracks: ["algebra"], level: slot <= 2 ? 7 : slot <= 4 ? 8 : 9, rating: slot <= 2 ? 1900 : slot <= 4 ? 2050 : 2200 });
    }
    return log;
  };

  it("offers the weekly session only in week 8 or later and only with a level-7 node open", () => {
    const solveL6 = (log: Log): void => {
      for (let i = 1; i <= 3; i++) {
        log.addProblem({ id: `own-sess-${i}`, label: `s${i}`, tracks: ["algebra"], level: 6, rating: 1750 });
        log.attempt(`own-sess-${i}`, { minutes: 20 });
      }
    };
    const closed = putnamHalf(new Log().settings({ experience: "some" }).placeAt(6));
    solveL6(closed);
    expect(sessionOpen(closed.state())).toBe(false);
    const closedPlan = plan(closed.state(), "2027-01-30");
    expect(closedPlan.items.some((i) => i.kind === "session")).toBe(false);
    expect(closedPlan.notices.join(" ")).toContain("The weekly session waits for a level-7 node to open");

    const open = putnamHalf(new Log().settings({ experience: "some" }).placeAt(6).openProofGate());
    solveL6(open);
    const s = open.state();
    expect(sessionOpen(s)).toBe(true);
    expect(plan(s, "2027-01-23").items.some((i) => i.kind === "session")).toBe(false); // week 7
    expect(plan(s, "2027-01-30").items.find((i) => i.kind === "session")).toMatchObject({ minutes: 180, packets: [["putnam-2020-a1", "putnam-2020-a2", "putnam-2020-a3"], ["putnam-2020-a4", "putnam-2020-a5", "putnam-2020-a6"]] });
  });
});

// Source: kernel spec, "Daily XP goal", "Course progress" and "Focus levels", and the captain's ask for XP every day.
describe("daily XP, course and focus levels", () => {
  const xpLog = (attempts: number, journal = true): Log => {
    const log = new Log().settings({ experience: "none" });
    for (let i = 1; i <= attempts; i++) {
      const id = `own-xp-${i}`;
      log.addProblem({ id, label: id, tracks: ["algebra"], level: 1, rating: 1000 });
      const a = log.attempt(id, { minutes: 20 });
      if (journal) log.journal(a, `tag-${i}`);
    }
    return log;
  };

  it("sets the daily goal from dailyXpGoal, else weeklyHours, else 45, and refuses goals outside 20-120", () => {
    expect(new Log().state().settings.dailyXpGoal).toBe(45);
    expect(new Log().settings({ weeklyHours: 3 }).state().settings.dailyXpGoal).toBe(30);
    expect(new Log().settings({ weeklyHours: 20 }).state().settings.dailyXpGoal).toBe(75);
    expect(new Log().settings({ dailyXpGoal: 60 }).settings({ weeklyHours: 3 }).state().settings.dailyXpGoal).toBe(60);
    expect(new Log().settings({ weeklyHours: 3 }).settings({ dailyXpGoal: 90 }).state().settings.dailyXpGoal).toBe(90);
    expect(settingsSchema.safeParse({ dailyXpGoal: 19 }).success).toBe(false);
    expect(settingsSchema.safeParse({ dailyXpGoal: 121 }).success).toBe(false);
    expect(settingsSchema.safeParse({ dailyXpGoal: 20.5 }).success).toBe(false);
  });

  it("budgets the plan's day at the goal", () => {
    expect(plan(new Log().state(), "2026-12-07").dayMinutes).toBe(45);
    expect(plan(new Log().settings({ dailyXpGoal: 60 }).state(), "2026-12-07").dayMinutes).toBe(60);
  });

  it("reports XP for today against the goal and a row for every day, with 0 on a quiet day", async () => {
    const { xpOf } = await import("../src/xp.ts");
    const log = xpLog(1);
    log.day("2026-12-10");
    const s = log.state();
    const x = xpOf(s, "2026-12-10");
    expect(x.days.map((d) => d.day)).toEqual(["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]);
    expect(x.days.map((d) => d.xp)).toEqual([20, 0, 0, 0]);
    expect(x.today).toEqual({ xp: 0, goal: 45 });
    expect(xpOf(s, "2026-12-07").today).toEqual({ xp: 20, goal: 45 });
  });

  it("reaches focus levels at 100, 300 and 600 XP and never goes down", () => {
    expect(focusOf(xpLog(4).state())).toMatchObject({ level: 0, xp: 80, toNext: 20 });
    expect(focusOf(xpLog(5).state())).toMatchObject({ level: 1, xp: 100, toNext: 200 });
    expect(focusOf(xpLog(15).state())).toMatchObject({ level: 2, xp: 300, toNext: 300 });
    const f = focusOf(xpLog(30).state());
    expect(f).toMatchObject({ level: 3, xp: 600 });
    expect(f.reached.map((r) => r.level)).toEqual([1, 2, 3]);
  });

  it("totals the course at 19,735 XP and 439 days at 45 XP a day", () => {
    const c = courseOf(new Log().state(), "2026-12-17");
    expect(c.totalXp).toBe(19735);
    expect(c.level).toBe(1);
    expect(c.progress).toBe(0);
    expect(c.atGoal).toEqual({ perDay: 45, days: 439, date: "2028-02-29" });
    expect(c.atChoices.map((f) => [f.perDay, f.days])).toEqual([[30, 658], [45, 439], [60, 329], [75, 263]]);
    expect(c.atRecent).toBeNull();
  });

  it("counts solves toward a node, a passed node whole and an earned hat's exam", () => {
    const c0 = courseOf(xpLog(1).state(), "2026-12-07");
    expect(c0.doneXp).toBeCloseTo(50, 9); // one of five solves on a 250 XP node
    expect(c0.progress).toBeCloseTo(50 / 19735, 9);
    const placed = new Log().placeAt(2);
    const before = courseOf(placed.state(), "2026-12-08").doneXp;
    placed.exam("genin");
    expect(courseOf(placed.state(), "2026-12-09").doneXp - before).toBeCloseTo(40, 9);
  });

  it("credits the levels a placement skipped, so a learner placed at L4 is not shown as at the start", () => {
    const c = courseOf(new Log().placeAt(4).state(), "2026-12-08");
    // Four core tracks skip L1-L3 at 250 XP a node: 4 x 3 x 250 = 3000, before the one placement solve at L4.
    expect(c.doneXp).toBeGreaterThanOrEqual(3000);
    expect(c.level).toBe(4);
  });

  it("scales the remaining XP by all XP over the estimate the learner's own work covers, once three nodes are passed", () => {
    const log = new Log().settings({ experience: "some" });
    const solve = (t: string, n: number): void => {
      for (let i = 1; i <= n; i++) {
        const id = `own-pace-${t}-${i}`;
        log.addProblem({ id, label: id, tracks: [t], level: 1, rating: 1000 });
        log.attempt(id, { minutes: 20 });
      }
    };
    for (const t of ["algebra", "number-theory", "combinatorics"]) solve(t, 5);
    const passed = courseOf(log.state(), "2026-12-08");
    expect(passed.passedNodes).toBe(3);
    expect(passed.pace).toBe(0.2); // 150 XP over 3 x 250 estimated
    solve("geometry", 4); // work in progress: 40 XP earned and 200 XP of estimate covered
    const inProgress = courseOf(log.state(), "2026-12-08");
    expect(inProgress.pace).toBeCloseTo(190 / 950, 9);
    expect(inProgress.remainingXp).toBeCloseTo((19735 - 950) * (190 / 950), 6);
  });

  it("leaves the levels a placement skipped out of the pace divisor", () => {
    const log = new Log().placeAt(2);
    const c = courseOf(log.state(), "2026-12-08");
    expect(c.pace).toBeNull(); // no node passed by solves yet
    for (const t of ["algebra", "number-theory", "combinatorics"]) for (let i = 1; i <= 5; i++) {
      const id = `own-skip-${t}-${i}`;
      log.addProblem({ id, label: id, tracks: [t], level: 2, rating: 1100 });
      log.attempt(id, { minutes: 20 });
    }
    const after = courseOf(log.state(), "2026-12-08");
    expect(after.passedNodes).toBe(3);
    // Done: the four skipped L1 nodes 1000, three passed L2 nodes 750, the geometry placement solve 1 of 5 on 250 XP = 50.
    // Earned: 15 practice attempts at 10 XP and 4 placement attempts at 5 XP.
    expect(after.doneXp).toBeCloseTo(1800, 6);
    expect(after.pace).toBeCloseTo(170 / 800, 9); // the 1000 skipped XP earned nothing, so it stays out of the divisor
    expect(after.pace as number).toBeGreaterThan(170 / 1800);
    });

});

describe("replay of an older log", () => {
  it("keeps a problem.added line from the six-level ladder by placing its prior in a window of the new one", () => {
    const log = new Log().addProblem({ id: "own-old-1", label: "old", tracks: ["algebra"], level: 1, rating: 1300 });
    const s = log.state();
    expect(s.issues).toEqual([]);
    expect(s.catalog["own-old-1"]?.level).toBe(3);
  });
});

// Source: PUT-26's review, "preserve old attempts, journals, proofs and credit on replay": the removed own problems stay known as retired stubs and a
// problem.added record that still carries a statement replays with the statement dropped.
describe("a log written before the content was linked", () => {
  const shipped = bundledContent();
  it("keeps an attempt on a removed own problem, with its rating credit", () => {
    const l = new Log("2026-12-21", 18).settings({ experience: "none" });
    const id = l.attempt("own-alg-01", { mode: "learn", minutes: 10 });
    const s = replay(l.events, shipped);
    expect(s.issues).toEqual([]);
    expect(s.attempts[id]?.outcome).toBe("solved");
    expect(s.ratings.algebra.attempts).toBe(1);
  });

  it("drops a legacy statement from a problem.added record instead of rejecting the log", () => {
    const l = new Log("2026-12-21", 18);
    l.addProblem({ id: "own-old-1", label: "Old", tracks: ["algebra"], level: 1, rating: 1000, answer: "1", statement: "Compute 1+0.", hints: ["a", "b", "c"] });
    const id = l.attempt("own-old-1", { minutes: 5 });
    const s = replay(l.events, shipped);
    expect(s.issues).toEqual([]);
    expect(s.catalog["own-old-1"]).toBeDefined();
    expect(Object.keys(s.catalog["own-old-1"] as object)).not.toContain("statement");
    expect(s.attempts[id]?.outcome).toBe("solved");
  });

  // Source: PUT-30's review: aime-2024-ii-13, aime-2024-ii-14 and amc12b-2014-22 were practice before the rules that removed them.
  it("replays attempts on the three contest problems that left practice, with credit and no issue", () => {
    const l = new Log("2026-12-21", 18);
    const ids = ["aime-2024-ii-13", "aime-2024-ii-14", "amc12b-2014-22"].map((p) => l.attempt(p, { minutes: 10 }));
    const s = replay(l.events, shipped);
    expect(s.issues).toEqual([]);
    for (const id of ids) expect(s.attempts[id]?.outcome).toBe("solved");
  });

  // Source: PUT-30's review, "retired records stay out of new work" and "reserved IDs are excluded from new re-solves, parks, rewrites":
  // an old partial, parked or rewrite-worthy attempt keeps its credit but queues nothing, before any exam packet and after it.
  it("queues no re-solve, park or rewrite for a retired stub or a reserved exam problem, and still credits the attempt", () => {
    for (const problem of ["own-alg-01", "aime-2025-ii-12"]) {
      const l = new Log("2026-12-21", 18);
      const partial = l.attempt(problem, { outcome: "partial", missType: "execution", minutes: 10 });
      const parked = l.attempt(problem, { outcome: "parked", minutes: 10 });
      const s = replay(l.events, shipped);
      expect(s.issues, problem).toEqual([]);
      expect(s.attempts[partial]?.outcome, problem).toBe("partial");
      expect(s.attempts[parked]?.outcome, problem).toBe("parked");
      expect(s.resolveQueue, problem).toEqual([]);
      expect(s.parked, problem).toEqual([]);
      expect(s.followups.filter((f) => f.kind === "rewrite"), problem).toEqual([]);
    }
  });

  it("queues a re-solve for ordinary practice, so the check above can fail", () => {
    const l = new Log("2026-12-21", 18);
    l.attempt("amc8-2002-1", { outcome: "partial", missType: "execution", minutes: 10 });
    const s = replay(l.events, shipped);
    expect(s.resolveQueue.map((r) => r.problemId)).toEqual(["amc8-2002-1"]);
    expect(s.followups.filter((f) => f.kind === "rewrite").map((f) => f.problemId)).toEqual(["amc8-2002-1"]);
  });

  it("routes no retired stub into the proof gate in week 3 or later", () => {
    const l = new Log("2026-12-21", 18).settings({ experience: "some" }).placeAt(2);
    l.attempt("amc8-2002-1", { minutes: 10 });
    for (const day of ["2027-01-11", "2027-01-12", "2027-01-13"]) {
      const items = plan(replay(l.events, shipped), day).items;
      for (const it of items) for (const id of [it.problemId, ...(it.problemIds ?? [])]) if (id) expect(shipped.problems.find((p) => p.id === id)?.source, `${day} ${id}`).not.toBe("retired");
    }
    const s = replay(l.events, shipped);
    expect(s.nodes.some((n) => n.track === "algebra" && n.level === 2 && n.status === "unlocked")).toBe(true);
  });

  // Source: PUT-30's review: a weak graded proof on a retired or reserved problem is history, not a rewrite to assign.
  it("assigns no rewrite for a retired or reserved proof graded below 8, yet still assigns one for a live proof", () => {
    const l = new Log("2026-12-21", 18);
    l.attempt("own-proof-01", { selfGrade: 4, minutes: 20 });
    l.attempt("putnam-2012-a1", { selfGrade: 4, minutes: 20 });
    const s = replay(l.events, shipped);
    for (const id of ["own-proof-01", "putnam-2012-a1"]) expect(s.proofGate.grades.some((g) => g.problemId === id), id).toBe(true);
    const wide = { ...s.settings, dailyXpGoal: 120 };
    const rewrites = (day: string) => plan(s, day, wide).items.filter((i) => i.kind === "rewrite").map((i) => i.problemId);
    for (const day of ["2026-12-22", "2026-12-24", "2026-12-26"]) expect(rewrites(day), day).toEqual([]);

    const live = new Log("2026-12-21", 18);
    live.attempt("zhao-pop-06", { selfGrade: 4, minutes: 20 });
    const ls = replay(live.events, shipped);
    expect(plan(ls, "2026-12-22", { ...ls.settings, dailyXpGoal: 120 }).items.filter((i) => i.kind === "rewrite").map((i) => i.problemId)).toEqual(["zhao-pop-06"]);
  });

  // Source: PUT-30's review: a lesson whose level or exercises are not reached stays locked however the learner got to one of its problems.
  it("keeps Modular arithmetic locked when its L1 problem is tried after Divisibility is mastered but before level 2 opens", () => {
    const l = new Log("2026-12-21", 18);
    for (const id of ["amc10a-2019-2", "amc8-2017-5"]) l.attempt(id);
    l.attempt("amc10b-2009-1", { outcome: "partial", missType: "knowledge" });
    const s = replay(l.events, shipped);
    expect(s.skills["divisibility-and-primes"]?.status).toBe("mastered");
    expect(s.nodes.find((n) => n.track === "number-theory" && n.level === 2)?.status).toBe("locked");
    expect(s.skills["modular-arithmetic"]).toMatchObject({ status: "locked" });
    const wide = { ...s.settings, dailyXpGoal: 120 };
    for (const day of ["2026-12-21", "2026-12-22"]) {
      const sent = plan(s, day, wide).items.filter((i) => i.kind === "knowledge" || i.techniqueIds?.includes("modular-arithmetic"));
      expect(sent, day).toEqual([]);
    }
    expect(s.followups.filter((f) => f.techniqueIds.includes("modular-arithmetic"))).toEqual([]);
  });

  // Source: PUT-30's review: a knowledge miss held back only by an unmastered prerequisite sends no one to the locked lesson.
  it("sends a knowledge miss on a Modular arithmetic problem to no locked lesson while Divisibility is not mastered", () => {
    const l = new Log("2026-12-21", 18);
    l.attempt("amc10b-2009-1", { outcome: "partial", missType: "knowledge" });
    const s = replay(l.events, shipped);
    expect(s.skills["divisibility-and-primes"]?.status).not.toBe("mastered");
    expect(s.skills["modular-arithmetic"]?.status).toBe("locked");
    const wide = { ...s.settings, dailyXpGoal: 120 };
    for (const day of ["2026-12-21", "2026-12-22"]) {
      const items = plan(s, day, wide).items;
      expect(items.filter((i) => i.kind === "knowledge" && i.techniqueIds?.includes("modular-arithmetic")), day).toEqual([]);
      expect(items.filter((i) => i.kind !== "lesson" && i.kind !== "skill-review" && i.techniqueIds?.includes("modular-arithmetic")), day).toEqual([]);
    }
  });

  // Source: PUT-30's review: a prerequisite whose own level is closed is not offered as the step before a missed technique.
  it("offers no locked prerequisite lesson after a knowledge miss on a Vieta problem while Algebra level 4 is closed", () => {
    const l = new Log("2026-12-21", 18);
    l.placeAt(3, ["algebra"]);
    l.attempt("amc10a-2003-18", { outcome: "partial", missType: "knowledge" });
    const s = replay(l.events, shipped);
    expect(s.nodes.find((n) => n.track === "algebra" && n.level === 3)?.status).toBe("unlocked");
    expect(s.nodes.find((n) => n.track === "algebra" && n.level === 4)?.status).toBe("locked");
    expect(s.skills["polynomial-remainder"]?.status).toBe("locked");
    const wide = { ...s.settings, dailyXpGoal: 120 };
    for (const day of ["2026-12-21", "2026-12-22"]) {
      const items = plan(s, day, wide).items;
      expect(items.filter((i) => i.techniqueIds?.some((t) => s.skills[t]?.status === "locked")), day).toEqual([]);
    }
  });

  // Source: PUT-30's review: solving a locked lesson's early problems keeps the credit but does not master the lesson before its level opens.
  it("does not master Modular arithmetic from two solves of its level 1 problems while its level is closed", () => {
    const l = new Log("2026-12-21", 18);
    for (const id of ["amc10a-2019-2", "amc8-2017-5", "amc10b-2009-1", "amc10b-2012-4"]) l.attempt(id);
    const s = replay(l.events, shipped);
    expect(s.skills["divisibility-and-primes"]?.status).toBe("mastered");
    expect(s.skills["modular-arithmetic"]).toMatchObject({ status: "locked", streak: 2 });
  });

});
