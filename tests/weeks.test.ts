import { describe, expect, it } from "vitest";
import { plan } from "../src/plan.ts";
import { replay } from "../src/replay.ts";
import { LEVEL_RATING_WINDOW, priorRating, TRACKS, type Track } from "../src/rules.ts";
import { buildQuiz } from "../src/quiz.ts";
import { nextPlacementProblem } from "../src/placement.ts";
import { Log } from "./helpers.ts";
import { bundledContent } from "../src/bundledContent.ts";

// Source: the approved plan for the weeks 1-8 content (SCR-105) and the captain's choice on the kernel review
// "Add free practice for both tracks and adjust ratings after placement" (PUT-7).
const shipped = bundledContent();
const byId = new Map(shipped.problems.map((p) => [p.id, p]));
const bySource = (s: string) => shipped.problems.filter((p) => p.source === s);

describe("contest problems", () => {
  it("ships about 30 AMC 12 and 50 AIME problems, each with an official key and three hints and no statement", () => {
    expect(bySource("amc12")).toHaveLength(30);
    expect(bySource("aime")).toHaveLength(50);
    for (const p of [...bySource("amc12"), ...bySource("aime")]) {
      expect(p.hints, p.id).toHaveLength(3);
      expect(p.statement, p.id).toBeUndefined();
      expect(p.where, p.id).toMatch(/^https:\/\/artofproblemsolving\.com\/wiki\/index\.php\/[^#]+_(AMC_12[AB]?|AIME_I{1,2})_Problems#Problem_\d+$/);
      expect(p.solutionUrl, p.id).toMatch(/^https:\/\/artofproblemsolving\.com\/wiki\/index\.php\/[^#]+_(AMC_12[AB]?|AIME_I{1,2})_Problems\/Problem_\d+$/);
      expect(p.solutionUrl, p.id).not.toBe(p.where);
      if (p.source === "aime") expect(p.answer, p.id).toMatch(/^(0|[1-9]\d{0,2})$/);
      else expect(p.answer, p.id).toMatch(/^[A-E]$/);
    }
  });

  // The plan's priors: AMC 12 #11-20 span 1150-1300, #21-25 span 1300-1600; AIME 1-5 span 1075-1300, 6-10 1375-1600, 11-15 1600-1825.
  it("rates each problem by its contest position, as the plan's priors say", () => {
    for (const p of bySource("amc12")) {
      const n = Number(p.id.split("-").pop());
      const [lo, hi, from, to] = n <= 20 ? [1150, 1300, 11, 20] : [1300, 1600, 21, 25];
      expect(p.rating, p.id).toBeGreaterThanOrEqual(lo);
      expect(p.rating, p.id).toBeLessThanOrEqual(hi);
      expect(Math.abs(p.rating - (lo + ((n - from) * (hi - lo)) / (to - from))), p.id).toBeLessThanOrEqual(75 / 2 + 2.5);
      expect(p.rating, p.id).toBeLessThanOrEqual(LEVEL_RATING_WINDOW[p.level][1]);
      expect(p.rating, p.id).toBeGreaterThanOrEqual(LEVEL_RATING_WINDOW[p.level][0]);
    }
    for (const p of bySource("aime")) {
      const n = Number(p.id.split("-").pop());
      const [lo, hi] = n <= 5 ? [1075, 1300] : n <= 10 ? [1375, 1600] : [1600, 1825];
      expect(p.rating, p.id).toBeGreaterThanOrEqual(lo);
      expect(p.rating, p.id).toBeLessThanOrEqual(hi);
      expect(p.rating, p.id).toBeGreaterThanOrEqual(LEVEL_RATING_WINDOW[p.level][0]);
      expect(p.rating, p.id).toBeLessThanOrEqual(LEVEL_RATING_WINDOW[p.level][1]);
    }
  });
});

describe("Putnam catalog", () => {
  const putnam = bySource("putnam");

  // Source: the contest's numbering: A1-A6 and B1-B6 through 2025, and from 2026 four sessions A-D of three problems.
  it("lists exactly the contest's problems of 1985-2026 by label and link, with no statement", () => {
    const expected: string[] = [];
    for (let y = 1985; y <= 2025; y++) for (const part of ["a", "b"]) for (let n = 1; n <= 6; n++) expected.push(`putnam-${y}-${part}${n}`);
    for (const part of ["a", "b", "c", "d"]) for (let n = 1; n <= 3; n++) expected.push(`putnam-2026-${part}${n}`);
    expect(putnam.map((p) => p.id).sort()).toEqual(expected.sort());
    for (const p of putnam) {
      expect(p.statement, p.id).toBeUndefined();
      expect(p.where, p.id).toBe(`https://kskedlaya.org/putnam-archive/${p.id.split("-")[1]}.pdf`);
    }
  });

  it("links solutions for 1995-2025 only, since the archive has none before or for 2026", () => {
    for (const p of putnam) {
      const year = Number(p.id.split("-")[1]);
      expect(p.solutionUrl === undefined, p.id).toBe(year < 1995 || year > 2025);
    }
  });

  // Plan: slots 1-2 are 1900, 3-4 are 2050, 5-6 are 2200; from 2026 the slots 1, 2, 3 of each session are 1900, 2050, 2200.
  it("rates by slot for both numberings", () => {
    expect(byId.get("putnam-2019-a2")?.rating).toBe(1900);
    expect(byId.get("putnam-2019-b4")?.rating).toBe(2050);
    expect(byId.get("putnam-2019-a6")?.rating).toBe(2200);
    expect(["a1", "b1", "c1", "d1"].map((s) => byId.get(`putnam-2026-${s}`)?.rating)).toEqual([1900, 1900, 1900, 1900]);
    expect(["a2", "b2", "c2", "d2"].map((s) => byId.get(`putnam-2026-${s}`)?.rating)).toEqual([2050, 2050, 2050, 2050]);
    expect(["a3", "b3", "c3", "d3"].map((s) => byId.get(`putnam-2026-${s}`)?.rating)).toEqual([2200, 2200, 2200, 2200]);
  });

  it("gives hints to the A1, A2, B1 and B2 problems of 2016-2025 and to no other", () => {
    const hinted = putnam.filter((p) => p.hints).map((p) => p.id).sort();
    const expected = [];
    for (let y = 2016; y <= 2025; y++) for (const s of ["a1", "a2", "b1", "b2"]) expected.push(`putnam-${y}-${s}`);
    expect(hinted).toEqual(expected.sort());
  });
});

describe("technique cards", () => {
  it("each has a worked example, known prerequisites, and a ladder whose problems use the technique", () => {
    expect(shipped.techniques).toHaveLength(30);
    const ids = new Set(shipped.techniques.map((t) => t.id));
    for (const t of shipped.techniques) {
      expect(t.example?.problem.length, t.id).toBeGreaterThan(20);
      expect(t.example?.solution.length, t.id).toBeGreaterThan(60);
      expect(t.sources.length, t.id).toBeGreaterThan(0);
      for (const pre of t.prerequisites) expect(ids.has(pre), `${t.id} needs ${pre}`).toBe(true);
      for (const id of Object.values(t.ladder).flat()) expect(byId.get(id)?.techniques, `${t.id} ladder ${id}`).toContain(t.id);
    }
  });

  it("gives every technique a lesson to practise (three problems) and a review (two problems) before any Putnam problem", () => {
    for (const t of shipped.techniques) {
      expect(t.ladder.apply.length, `${t.id} apply`).toBeGreaterThanOrEqual(3);
      expect(t.ladder.choose.length, `${t.id} choose`).toBeGreaterThanOrEqual(2);
      for (const id of [...t.ladder.apply, ...t.ladder.choose, ...t.ladder.combine]) expect(byId.get(id)?.source, id).not.toBe("putnam");
    }
  });

  // Review finding: three rungs were empty, so the planner had nothing to offer at that step of the ladder.
  it("fills every rung of every ladder", () => {
    for (const t of shipped.techniques) for (const [rung, ids] of Object.entries(t.ladder)) expect(ids.length, `${t.id} ${rung}`).toBeGreaterThan(0);
  });

  it("keeps ladders in rising difficulty across rungs", () => {
    for (const t of shipped.techniques) {
      const top = (ids: string[]) => Math.max(0, ...ids.map((i) => byId.get(i)?.rating ?? 0));
      const low = (ids: string[]) => Math.min(Infinity, ...ids.map((i) => byId.get(i)?.rating ?? Infinity));
      expect(top(t.ladder.apply), t.id).toBeLessThanOrEqual(low(t.ladder.choose));
      if (t.ladder.combine.length) expect(top(t.ladder.choose), t.id).toBeLessThanOrEqual(low(t.ladder.combine));
    }
  });

  it("has an example with balanced math delimiters", () => {
    for (const t of shipped.techniques) {
      const text = `${t.example?.problem}\n${t.example?.solution}`.replaceAll("$$", "");
      expect((text.match(/(?<!\\)\$/g) ?? []).length % 2, t.id).toBe(0);
    }
  });
});

describe("roadmap content", () => {
  it("titles every present node and describes weeks 1-8 in order", () => {
    for (const n of shipped.roadmap.nodes.filter((x) => !x.absent)) {
      expect(n.title, `${n.track}:${n.level}`).toBeTruthy();
      expect(n.focus, `${n.track}:${n.level}`).toBeTruthy();
    }
    expect(shipped.roadmap.weeks.map((w) => w.week)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  // Review finding: the set must reach level 1, since a placement that starts at level 2 cannot place a beginner. It stops at
  // level 6: level 7 waits behind the proof gate, so a placement can never open it.
  it("names a 12-problem placement set of two per track that spans levels 1 to 6", () => {
    const set = shipped.roadmap.placement.map((id) => byId.get(id));
    expect(set).toHaveLength(12);
    const levels = set.map((p) => p?.level ?? 0);
    expect(Math.min(...levels)).toBe(1);
    expect(Math.max(...levels)).toBe(6);
    for (const t of TRACKS) expect(set.filter((p) => p?.tracks[0] === t), t).toHaveLength(2);
  });
});

describe("free bridge practice", () => {
  const bridge: Track[] = ["analysis", "linear-algebra"];
  const placementIds = new Set(shipped.roadmap.placement);

  // Review finding: practice for levels 1-3 comes from AMC and AIME; own problems fill only the analysis and linear algebra bridge,
  // and ladder-only own problems stay out of the frontier.
  it("keeps own problems out of the frontier unless they are bridge practice", () => {
    for (const p of bySource("own")) {
      const bridgeOnly = p.tracks.every((t) => bridge.includes(t));
      if (!bridgeOnly && p.kind !== "proof") expect(p.ladderOnly, p.id).toBe(true);
    }
  });

  it("keeps ten or more own level 5-6 problems per bridge track outside the placement set", () => {
    for (const t of bridge) {
      const free = shipped.problems.filter((p) => p.source === "own" && (p.level === 5 || p.level === 6) && p.tracks.includes(t) && !placementIds.has(p.id));
      expect(free.length, t).toBeGreaterThanOrEqual(10);
      for (const p of free) {
        expect(p.rating, p.id).toBeGreaterThanOrEqual(LEVEL_RATING_WINDOW[5][0]);
        expect(p.statement, p.id).toBeTruthy();
        expect(p.answer, p.id).toBeTruthy();
        expect(p.hints, p.id).toHaveLength(3);
      }
    }
  });

  // PUT-7: placement must not use up the free practice before three distinct solves unlock level 4.
  it.each(bridge)("a learner who solved the whole placement set still reaches a new %s solve and meets level 6's left-node rule", (track) => {
    const log = new Log();
    log.add("packet.started", { packetId: "pl", kind: "placement", problemIds: shipped.roadmap.placement });
    for (const id of shipped.roadmap.placement) log.attempt(id, { mode: "placement", minutes: 12 });
    log.add("packet.finished", { packetId: "pl", minutes: 150 });
    const solved: string[] = [];
    let day = new Date("2026-12-14T12:00:00Z");
    for (let i = 0; i < 60 && (solved.length < 3 || !replay(log.events, shipped).proofGate.open); i++) {
      const date = day.toISOString().slice(0, 10);
      log.day(date);
      const s = replay(log.events, shipped);
      const today = plan(s, date, { ...s.settings, weeklyHours: 20, trackFocus: [track] });
      // The learner opens the proof gate only through the proofs the planner offers.
      for (const proof of today.items.filter((x) => x.reason.code === "proof-gate")) if (proof.problemId) log.attempt(proof.problemId, { selfGrade: 8, minutes: 20 });
      // The lift to 1600 puts the 1625-1675 bridge problems at about a 40-50% chance, so they arrive as stretch items, not frontier,
      // and the planner rotates tracks: the learner follows every practice item it offers and counts the bridge ones.
      for (const x of today.items.filter((i) => (i.kind === "frontier" || i.kind === "stretch") && i.reason.code !== "proof-gate" && i.problemId)) {
        log.attempt(x.problemId as string, { minutes: 12 });
        if (x.reason.track === track && solved.length < 3) solved.push(x.problemId as string);
      }
      day = new Date(day.getTime() + 86_400_000);
    }
    const s = replay(log.events, shipped);
    expect(s.issues).toEqual([]);
    // The placement set's two bridge solves count toward the node's three, so one new solve completes the rule.
    expect(solved.length).toBeGreaterThanOrEqual(1);
    expect(new Set(solved).size).toBe(solved.length);
    for (const id of solved) {
      expect(placementIds.has(id), id).toBe(false);
      expect(byId.get(id)?.tracks, id).toContain(track);
    }
    expect(s.nodes.find((n) => n.track === track && n.level === 5)?.solves).toBeGreaterThanOrEqual(3);
    // Level 6 then waits only for its Jonin hat, never for the left node: the next step is the exam.
    expect(s.nodes.find((n) => n.track === track && n.level === 6)).toMatchObject({ status: "locked", blockedBy: "hat" });
  });

  it("starts the bridge ratings at the middle of level 5 after placement, so level 5 practice is in band", () => {
    const log = new Log();
    log.add("packet.started", { packetId: "pl", kind: "placement", problemIds: shipped.roadmap.placement });
    for (const id of shipped.roadmap.placement) log.attempt(id, { mode: "placement", minutes: 12 });
    log.add("packet.finished", { packetId: "pl", minutes: 150 });
    const s = replay(log.events, shipped);
    for (const t of bridge) expect(s.ratings[t].rating).toBeGreaterThanOrEqual(priorRating(5));
    expect(priorRating(5)).toBe(1600);
  });
});

// Review finding: Putnam problems must stay out of quizzes and placement probes until the proof gate is open.
describe("Putnam problems before the proof gate", () => {
  it("never appear as a placement probe, however many problems the learner misses", () => {
    const log = new Log();
    log.add("packet.started", { packetId: "pl", kind: "placement", problemIds: shipped.roadmap.placement });
    for (const id of shipped.roadmap.placement) log.attempt(id, { mode: "placement", minutes: 30, outcome: "read-solution", stuckOn: "the first step" });
    const probes: string[] = [];
    for (let i = 0; i < 60; i++) {
      const next = nextPlacementProblem(replay(log.events, shipped));
      if (!next) break;
      probes.push(next.id);
      log.attempt(next.id, { mode: "placement", minutes: 30, outcome: "read-solution", stuckOn: "the first step" });
    }
    expect(probes.length).toBeGreaterThan(0);
    for (const id of probes) {
      expect(byId.get(id)?.source, id).not.toBe("putnam");
      expect(byId.get(id)?.ladderOnly, id).toBeFalsy();
    }
  });

  // With every non-Putnam problem of the technique attempted, only Putnam problems can fill the quiz; the open gate is the control.
  it("never appear in a quiz while the gate is closed, though they fill one once it is open", () => {
    const id = "am-gm";
    const quizIds = (open: boolean): string[] => {
      const log = new Log();
      for (const p of shipped.problems) if (p.source !== "putnam" && p.techniques.includes(id)) log.attempt(p.id, { minutes: 10, idea: 2 });
      if (open) log.placeAt(9).openProofGate();
      const s = replay(log.events, shipped);
      expect(s.skills[id]?.status).toBe("mastered");
      expect(s.proofGate.open).toBe(open);
      return buildQuiz(s)?.problemIds ?? [];
    };
    expect(quizIds(true).filter((x) => byId.get(x)?.source === "putnam").length).toBeGreaterThan(0);
    expect(quizIds(false).filter((x) => byId.get(x)?.source === "putnam")).toEqual([]);
  });
});

describe("hinted Putnam problems", () => {
  // Review finding: the 40 hinted problems (A1, A2, B1, B2 of 2016-2025) are the early practice set, so each carries a technique tag.
  it("carry a technique in all but five of the 40 cases, so the planner can place them", () => {
    const hinted = shipped.problems.filter((p) => p.source === "putnam" && p.hints);
    expect(hinted).toHaveLength(40);
    expect(hinted.filter((p) => p.techniques.length === 0).length).toBeLessThanOrEqual(5);
  });
});

describe("references", () => {
  it("index 20 of Prof. Omar's sections with seven exercises each, and map the AoPS Volume 2 chapters to a track and levels", () => {
    const refs = shipped.references;
    expect(refs?.omar.sections.map((x) => x.section)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    for (const sec of refs?.omar.sections ?? []) expect(sec.exercises, `section ${sec.section}`).toBe(7);
    expect(refs?.aops2.chapters.length).toBeGreaterThan(10);
    for (const ch of refs?.aops2.chapters ?? []) expect(ch.levels.length, `chapter ${ch.chapter}`).toBe(2);
  });
});
