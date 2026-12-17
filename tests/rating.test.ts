import { describe, expect, it } from "vitest";
import {
  DEFAULT_START_RATING,
  expectedScore,
  hintUnlockMinutes,
  kFactor,
  priorRating,
  solutionUnlockMinutes,
} from "../src/rules.ts";
import { scoreOf } from "../src/replay.ts";
import { content, Log } from "./helpers.ts";

// Spec: "rating = 1000 + 150 x (difficulty - 1)", Elo expected = 1/(1+10^((problem-you)/400)).
describe("priors and expected score", () => {
  it("derives priors from the AoPS difficulty scale", () => {
    expect(priorRating(1)).toBe(1000);
    expect(priorRating(2)).toBe(1150); // AMC 12 #11 floor, the level-1 threshold
    expect(priorRating(7)).toBe(1900); // Putnam slots 1-2
    expect(priorRating(8)).toBe(2050);
    expect(priorRating(9)).toBe(2200);
  });
  it("gives 50% at equal rating and the 400-point rule of ten", () => {
    expect(expectedScore(1500, 1500)).toBe(0.5);
    expect(expectedScore(1500, 1900)).toBeCloseTo(1 / 11, 10);
    expect(expectedScore(1900, 1500)).toBeCloseTo(10 / 11, 10);
  });
});

// Spec: "K is 40 for a track's first 10 attempts, 24 to 40 attempts, 16 after".
describe("K factor tiers", () => {
  it.each([
    [0, 40],
    [9, 40],
    [10, 24],
    [39, 24],
    [40, 16],
    [200, 16],
  ])("attempt count %i uses K %i", (attempts, k) => {
    expect(kFactor(attempts)).toBe(k);
  });
});

// Spec: "Example: you are 1500 in algebra. A 1600 problem gives 36% expected. You solve it after H2
// (score 0.6): K 40 x (0.6 - 0.36) = +10 points."
describe("the worked example", () => {
  it("moves a 1500 algebra rating by +10 for an H2 solve of a 1600 problem", () => {
    const log = new Log();
    log.settings({ startRatings: { algebra: 1500 } });
    log.addProblem({ id: "own-worked-example", label: "Worked example", tracks: ["algebra"], level: 3, rating: 1600 });
    const a = log.attempt("own-worked-example", { hints: [[1, 15], [2, 20]], minutes: 40 });
    const s = log.state();
    const u = s.attempts[a]?.updates[0];
    expect(u?.expected).toBeCloseTo(0.36, 2);
    expect(u?.score).toBe(0.6);
    expect(u?.k).toBe(40);
    const delta = (u?.after ?? 0) - (u?.before ?? 0);
    expect(delta).toBeCloseTo(9.6, 1);
    expect(Math.round(delta)).toBe(10);
    expect(s.ratings.algebra.rating).toBeCloseTo(1509.6, 1);
    expect(s.ratings["number-theory"].rating).toBe(DEFAULT_START_RATING);
  });

  it("uses K 24 for a track's eleventh scored attempt and K 16 for its forty-first", () => {
    const log = new Log();
    const ids: string[] = [];
    for (let i = 0; i < 41; i++) ids.push(log.attempt("own-alg-01", { minutes: 5 }));
    const s = log.state();
    expect(s.attempts[ids[9] as string]?.updates[0]?.k).toBe(40);
    expect(s.attempts[ids[10] as string]?.updates[0]?.k).toBe(24);
    expect(s.attempts[ids[39] as string]?.updates[0]?.k).toBe(24);
    expect(s.attempts[ids[40] as string]?.updates[0]?.k).toBe(16);
    expect(s.ratings.algebra.attempts).toBe(41);
  });

  it("updates every track of a multi-track problem and skips parked attempts", () => {
    const log = new Log();
    const proof = log.attempt("own-proof-03", { minutes: 25, selfGrade: 8 });
    log.attempt("own-nt-03", { minutes: 40, outcome: "parked" });
    const s = log.state();
    expect(s.attempts[proof]?.updates.map((u) => u.track).sort()).toEqual(["combinatorics", "number-theory"]);
    expect(s.ratings["number-theory"].attempts).toBe(1);
  });
});

// Spec: "Outcome scores: clean 1.0, after H1 0.8, after H2 0.6, after H3 0.4, read the solution 0.1, proofs self-grade / 10".
describe("outcome scores", () => {
  const c = content();
  const answer = c.problems.find((p) => p.id === "own-alg-01");
  const proof = c.problems.find((p) => p.id === "own-proof-01");
  if (!answer || !proof) throw new Error("fixture problems missing");
  it.each([
    [0, 1.0],
    [1, 0.8],
    [2, 0.6],
    [3, 0.4],
  ] as const)("a solve after %i hints scores %f", (hints, score) => {
    expect(scoreOf(answer, "solved", hints, undefined)).toBeCloseTo(score, 10);
  });
  it("scores reading the solution 0.1 and a partial at half of a solve", () => {
    expect(scoreOf(answer, "read-solution", 2, undefined)).toBe(0.1);
    expect(scoreOf(answer, "partial", 0, undefined)).toBe(0.5);
  });
  it("scores a proof by its self-grade over ten, capped at 0.1 once the solution was read", () => {
    expect(scoreOf(proof, "solved", 0, 8)).toBe(0.8);
    expect(scoreOf(proof, "solved", 2, 10)).toBe(1);
    expect(scoreOf(proof, "read-solution", 0, 9)).toBe(0.1);
  });
});

// Spec: hints unlock after 10 minutes at L1-L3, 15 at L4-L6, 30 at L7-L9; the solution link at twice that.
describe("hint timing", () => {
  it.each([
    [1, 10],
    [3, 10],
    [4, 15],
    [6, 15],
    [7, 30],
    [9, 30],
  ])("level %i unlocks hints at %i minutes and the solution at twice that", (level, minutes) => {
    expect(hintUnlockMinutes(level)).toBe(minutes);
    expect(solutionUnlockMinutes(level)).toBe(2 * minutes);
  });
});
