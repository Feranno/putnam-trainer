import { describe, expect, it } from "vitest";
import { masteredByWeek, medianOf, transferByWeek } from "../src/ui/progressData.ts";
import { Log, week2State } from "./helpers.ts";

// Intent (PUT-5 Progress): lead with transfer on problems not seen before, from first attempts only; a re-solve is
// retention evidence and must not inflate it.

describe("transferByWeek", () => {
  it("counts only each problem's first attempt", () => {
    const log = new Log("2026-12-07");
    log.addProblem({ id: "own-t-l1", label: "t1", tracks: ["algebra"], level: 1, rating: 1000 });
    log.addProblem({ id: "own-t-l3", label: "t3", tracks: ["algebra"], level: 3, rating: 1300 });
    log.attempt("own-t-l1", { outcome: "partial", minutes: 20 });
    // Week 2: the same problem solved is a re-solve, so it does not count; the L3 problem is new.
    log.day("2026-12-15");
    log.attempt("own-t-l1", { minutes: 15 });
    log.attempt("own-t-l3", { hints: [[1, 16]] as [number, number][], minutes: 25 });
    const t = transferByWeek(log.state());
    expect(t[0]).toEqual({ week: 1, attempted: 1, solved: 0, hardest: null, hintsPerSolve: null, medianGrade: null });
    expect(t[1]).toEqual({ week: 2, attempted: 1, solved: 1, hardest: 3, hintsPerSolve: 1, medianGrade: null });
  });

  it("gives the median first-attempt proof grade", () => {
    const log = new Log("2026-12-07");
    log.attempt("own-proof-01", { selfGrade: 2 });
    log.attempt("own-proof-02", { selfGrade: 9 });
    log.attempt("own-proof-03", { selfGrade: 8 });
    expect(transferByWeek(log.state())[0]?.medianGrade).toBe(8);
  });

  it("reads the real week-2 log without a gap in weeks", () => {
    const t = transferByWeek(week2State());
    expect(t.length).toBeGreaterThan(0);
    expect(t.map((x) => x.week)).toEqual(t.map((_, i) => i + 1));
  });
});

describe("medianOf and masteredByWeek", () => {
  it("takes the middle of an odd count and the mean of the middle two of an even count", () => {
    expect(medianOf([3, 1, 2])).toBe(2);
    expect(medianOf([4, 1, 2, 3])).toBe(2.5);
    expect(medianOf([])).toBeNull();
  });
  it("is empty before any technique is mastered", () => {
    expect(masteredByWeek(new Log().state())).toEqual([]);
  });
});
