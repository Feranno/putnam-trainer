import { describe, expect, it } from "vitest";
import { currentStage, stagesOf } from "../src/ui/stages.ts";
import { Log } from "./helpers.ts";

// Intent (PUT-19, chosen by the captain): the four Naruto scenes are an achievement system unlocked by milestones the
// kernel already computes: the bell test from the start, the Chunin Exams at the four-proof gate, the Valley of the
// End at the line into Putnam L4, and Hokage Rock at L6 mastery.

const unlocked = (log: Log): string[] => stagesOf(log.state()).filter((s) => s.unlocked).map((s) => s.id);

/** Adds `n` problems at a level of one track and solves each, with no hints. */
function solveAt(log: Log, level: number, rating: number, n: number, tag: string): void {
  for (let i = 1; i <= n; i++) {
    const id = `own-${tag}-l${level}-${i}`;
    log.addProblem({ id, label: id, tracks: ["algebra"], level, rating });
    log.attempt(id, { minutes: 20 });
  }
}

describe("stages follow the kernel's milestones", () => {
  it("opens only the bell test on a fresh log", () => {
    expect(unlocked(new Log())).toEqual(["bell"]);
  });

  it("does not open the Chunin Exams for three proofs graded 8 and one graded 7", () => {
    const log = new Log();
    for (const p of ["own-proof-01", "own-proof-02", "own-proof-03"]) log.attempt(p, { selfGrade: 8 });
    log.attempt("own-proof-04", { selfGrade: 7 });
    const chunin = stagesOf(log.state()).find((s) => s.id === "chunin");
    expect(chunin).toMatchObject({ unlocked: false, have: 3, need: 4 });
    expect(chunin?.detail).toBe("3 of 4 written proofs graded 8 or more.");
  });

  it("opens the Chunin Exams at the fourth proof graded 8, but not the Valley of the End", () => {
    const log = new Log().openProofGate();
    expect(unlocked(log)).toEqual(["bell", "chunin"]);
  });

  it("opens the Valley of the End when a level-4 node opens: gate open and three solves in the L3 node to its left", () => {
    const log = new Log().openProofGate();
    solveAt(log, 3, 1700, 3, "a");
    expect(unlocked(log)).toEqual(["bell", "chunin", "valley"]);
  });

  it("keeps the Valley of the End closed with three L3 solves but a closed gate", () => {
    const log = new Log();
    solveAt(log, 3, 1700, 3, "a");
    expect(unlocked(log)).toEqual(["bell"]);
  });

  it("opens Hokage Rock only when a level-6 node is passed: five solves and the rating threshold", () => {
    const log = new Log().settings({ startRatings: { algebra: 2300 } }).openProofGate();
    solveAt(log, 3, 1700, 3, "a");
    solveAt(log, 4, 1900, 3, "a");
    solveAt(log, 5, 2100, 3, "a");
    solveAt(log, 6, 2200, 4, "a");
    const before = stagesOf(log.state()).find((s) => s.id === "hokage");
    expect(before?.unlocked).toBe(false);
    expect(before?.detail).toBe("The best level-6 node has 4 of 5 solves and also needs its rating threshold.");
    solveAt(log, 6, 2200, 1, "b");
    expect(unlocked(log)).toEqual(["bell", "chunin", "valley", "hokage"]);
  });
});

describe("the scene worn", () => {
  it("follows the furthest unlocked scene unless the player picks an unlocked one", () => {
    const stages = stagesOf(new Log().openProofGate().state());
    expect(currentStage(stages, null).id).toBe("chunin");
    expect(currentStage(stages, "bell").id).toBe("bell");
    expect(currentStage(stages, "hokage").id).toBe("chunin");
  });
});
