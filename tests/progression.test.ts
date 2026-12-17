import { describe, expect, it } from "vitest";
import type { State } from "../src/state.ts";
import { Log } from "./helpers.ts";

const node = (s: State, track: string, level: number) => {
  const n = s.nodes.find((x) => x.track === track && x.level === level);
  if (!n) throw new Error(`no node ${track} ${level}`);
  return n;
};

// Level-1 algebra problems, each rated 1150-1225 so a clean solve at the default 1300 rating is easy.
const addL1Algebra = (log: Log, n: number): string[] => {
  const ids: string[] = [];
  for (let i = 1; i <= n; i++) {
    const id = `own-extra-a${i}`;
    ids.push(id);
    log.addProblem({ id, label: `Extra algebra ${i}`, tracks: ["algebra"], level: 1, rating: 1150 });
  }
  return ids;
};

// Spec: "Unlock: three solves scoring 0.6 or more in the node to the left."
describe("unlock", () => {
  it("opens the next node on the third solve scoring 0.6, not the second", () => {
    const log = new Log();
    log.attempt("own-alg-01");
    log.attempt("own-proof-01", { selfGrade: 9 });
    expect(node(log.state(), "algebra", 2).status).toBe("locked");
    expect(node(log.state(), "algebra", 2).blockedBy).toBe("left-node");
    log.attempt("own-proof-04", { selfGrade: 6 }); // exactly 0.6 counts
    const s = log.state();
    expect(node(s, "algebra", 1).solves).toBe(3);
    expect(node(s, "algebra", 2).status).toBe("unlocked");
  });

  it("does not count a 0.4 solve, a read solution, a parked attempt, or one problem solved three times", () => {
    const log = new Log();
    log.attempt("own-alg-01");
    log.attempt("own-proof-01", { selfGrade: 5 });
    log.attempt("own-proof-04", { selfGrade: 9, outcome: "read-solution" });
    log.attempt("own-alg-01");
    log.attempt("own-alg-01");
    const s = log.state();
    expect(node(s, "algebra", 1).solves).toBe(1);
    expect(node(s, "algebra", 2).status).toBe("locked");
  });

  it("counts a hinted solve at H3 (0.4) as no solve, and an H2 solve (0.6) as one", () => {
    const log = new Log();
    log.attempt("own-alg-01", { hints: [[1, 10], [2, 11], [3, 12]], minutes: 15 });
    log.attempt("own-proof-01", { selfGrade: 9 });
    log.attempt("own-proof-04", { selfGrade: 9 });
    expect(node(log.state(), "algebra", 1).solves).toBe(2);
    log.attempt("own-alg-01", { hints: [[1, 10], [2, 11]], minutes: 15 });
    expect(node(log.state(), "algebra", 1).solves).toBe(3);
  });

  it("starts analysis and linear algebra at L3 and marks L1-L2 of both absent", () => {
    const s = new Log().state();
    expect(s.nodes.filter((n) => n.status === "absent").map((n) => `${n.track}:${n.level}`)).toEqual([
      "analysis:1",
      "analysis:2",
      "linear-algebra:1",
      "linear-algebra:2",
    ]);
    expect(node(s, "analysis", 3).status).toBe("unlocked");
    expect(node(s, "linear-algebra", 3).status).toBe("unlocked");
    expect(node(s, "algebra", 1).status).toBe("unlocked");
    expect(node(s, "algebra", 3).status).toBe("locked");
  });

  it("keeps a node unlocked once earned", () => {
    const log = new Log();
    log.attempt("own-alg-01");
    log.attempt("own-proof-01", { selfGrade: 9 });
    log.attempt("own-proof-04", { selfGrade: 9 });
    for (let i = 0; i < 5; i++) log.attempt("own-alg-02", { outcome: "read-solution", minutes: 25 });
    expect(node(log.state(), "algebra", 2).status).toBe("unlocked");
  });
});

// Spec: "Pass: track rating at or above the level threshold and five solves."
describe("pass", () => {
  it("passes level 1 on the fifth solve with a rating at or above 1150", () => {
    const log = new Log();
    const extra = addL1Algebra(log, 2);
    for (const p of ["own-alg-01", "own-proof-01", "own-proof-04", ...extra.slice(0, 1)]) log.attempt(p, { selfGrade: 9 });
    expect(node(log.state(), "algebra", 1).status).toBe("unlocked");
    log.attempt(extra[1] as string);
    const s = log.state();
    expect(node(s, "algebra", 1).solves).toBe(5);
    expect(s.ratings.algebra.rating).toBeGreaterThanOrEqual(1150);
    expect(node(s, "algebra", 1).status).toBe("passed");
  });

  it("holds at unlocked with five solves while the rating is below the threshold", () => {
    const log = new Log();
    log.settings({ startRatings: { algebra: 1000 } });
    const extra = addL1Algebra(log, 2);
    for (const p of ["own-alg-01", "own-proof-01", "own-proof-04", ...extra]) {
      // H2 solves score 0.6: five solves, but each moves a 1000 rating only a few points
      log.attempt(p, p.startsWith("own-proof") ? { selfGrade: 6 } : { hints: [[1, 10], [2, 11]], minutes: 15 });
    }
    const s = log.state();
    expect(node(s, "algebra", 1).solves).toBe(5);
    expect(s.ratings.algebra.rating).toBeLessThan(1150);
    expect(node(s, "algebra", 1).status).toBe("unlocked");
  });
});

// Spec: "L4 needs the proof gate: four written proofs self-graded 8 or more."
describe("proof gate", () => {
  const solveL3Algebra = (log: Log): void => {
    for (let i = 1; i <= 3; i++) log.addProblem({ id: `own-extra-l3-${i}`, label: `L3 ${i}`, tracks: ["algebra"], level: 3, rating: 1650 });
    for (let i = 1; i <= 3; i++) log.attempt(`own-extra-l3-${i}`, { minutes: 30 });
  };

  it("keeps level 4 locked behind the gate even with three level-3 solves", () => {
    const log = new Log();
    solveL3Algebra(log);
    const s = log.state();
    expect(node(s, "algebra", 3).solves).toBe(3);
    expect(node(s, "algebra", 4).status).toBe("locked");
    expect(node(s, "algebra", 4).blockedBy).toBe("proof-gate");
    expect(s.proofGate).toMatchObject({ have: 0, need: 4, open: false });
  });

  it("opens on the fourth proof graded 8 or more and not on three", () => {
    const log = new Log();
    solveL3Algebra(log);
    log.attempt("own-proof-01", { selfGrade: 9 });
    log.attempt("own-proof-02", { selfGrade: 8 });
    log.attempt("own-proof-03", { selfGrade: 7.9 });
    expect(log.state().proofGate).toMatchObject({ have: 2, open: false });
    log.attempt("own-proof-04", { selfGrade: 10 });
    expect(log.state().proofGate).toMatchObject({ have: 3, open: false });
    expect(node(log.state(), "algebra", 4).status).toBe("locked");
    log.attempt("own-proof-03", { selfGrade: 8 }); // the rewrite lifts its best grade
    const s = log.state();
    expect(s.proofGate).toMatchObject({ have: 4, open: true });
    expect(node(s, "algebra", 4).status).toBe("unlocked");
  });

  it("counts a proof once however often it is written", () => {
    const log = new Log();
    for (let i = 0; i < 4; i++) log.attempt("own-proof-01", { selfGrade: 9 });
    expect(log.state().proofGate).toMatchObject({ have: 1, open: false });
  });
});

// Spec: knowledge -> technique card and a level-1 ladder problem; recognition -> extra recall cards;
// execution -> a proof rewrite the next day; triage -> more timed packets.
describe("miss-type responses", () => {
  it("queues the technique's first ladder problem after a knowledge miss, until it is attempted", () => {
    const log = new Log();
    log.attempt("own-alg-03", { outcome: "read-solution", minutes: 40, missType: "knowledge" });
    const f = log.state().followups;
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "knowledge", problemId: "own-proof-04", techniqueIds: ["am-gm"], dueDay: "2026-12-07" });
    log.attempt("own-proof-04", { selfGrade: 7 });
    expect(log.state().followups).toEqual([]);
  });

  it("lets a knowledge follow-up with no ladder problem lapse the day after it was due", () => {
    const log = new Log();
    log.attempt("own-geo-02", { outcome: "read-solution", minutes: 25, missType: "knowledge" });
    expect(log.state().followups[0]).toMatchObject({ kind: "knowledge", problemId: null });
    log.attempt("own-geo-01", { minutes: 5 });
    expect(log.state().followups).toHaveLength(1);
    log.day("2026-12-08");
    log.attempt("own-geo-01", { minutes: 5 });
    expect(log.state().followups).toEqual([]);
  });

  it("adds recall cards for the missed problem's techniques after a recognition miss", () => {
    const log = new Log();
    log.attempt("own-comb-02", { missType: "recognition" });
    const card = log.state().cards["technique-recurrences"];
    expect(card?.kind).toBe("technique");
    expect(card?.dueDay).toBe("2026-12-08");
  });

  it("schedules a rewrite for the next day after an execution miss, cleared when the problem is attempted", () => {
    const log = new Log();
    log.attempt("own-proof-04", { selfGrade: 5, missType: "execution" });
    expect(log.state().followups[0]).toMatchObject({ kind: "rewrite", problemId: "own-proof-04", dueDay: "2026-12-08" });
    log.attempt("own-proof-04", { selfGrade: 8 });
    expect(log.state().followups).toEqual([]);
  });

  it("queues a timed packet after a triage miss until a timed packet finishes", () => {
    const log = new Log();
    log.attempt("own-alg-02", { missType: "triage", outcome: "partial" });
    expect(log.state().followups[0]).toMatchObject({ kind: "timed-packet", dueDay: "2026-12-08" });
    log.add("packet.started", { packetId: "t1", kind: "timed", problemIds: ["own-alg-01"] });
    log.add("packet.finished", { packetId: "t1" });
    expect(log.state().followups).toEqual([]);
  });
});

describe("tricks and milestones from the journal", () => {
  it("collects distinct memory tags, normalised, into the book of tricks", () => {
    const log = new Log();
    const a = log.attempt("own-alg-01");
    log.journal(a, "Square a sum ");
    log.journal(log.attempt("own-alg-02"), "square   a SUM");
    log.journal(log.attempt("own-nt-01"), "find the cycle");
    log.journal(log.attempt("own-nt-02"), "   ");
    const s = log.state();
    expect(s.tricks.map((t) => [t.tag, t.count, t.firstProblemId])).toEqual([
      ["square a sum", 2, "own-alg-01"],
      ["find the cycle", 1, "own-nt-01"],
    ]);
  });

  it("achieves the Putnam and session milestones from putnam-sourced attempts and a finished session packet", () => {
    const log = new Log().addProblem({ id: "putnam-2019-a1", source: "putnam", label: "Putnam 2019 A1", kind: "proof", tracks: ["number-theory"], level: 4, difficulty: 7 });
    log.attempt("putnam-2019-a1", { hints: [[1, 30], [2, 31]], minutes: 60, selfGrade: 8 });
    log.add("packet.started", { packetId: "s1", kind: "session", problemIds: ["putnam-2019-a1"] });
    log.tick(90);
    log.add("packet.finished", { packetId: "s1", minutes: 90 });
    const m = (id: string) => log.state().milestones.find((x) => x.id === id);
    expect(m("first-putnam-attempt")?.achievedAt).toBeDefined();
    expect(m("first-putnam-solve")?.achievedAt).toBeDefined();
    expect(m("putnam-solves-10")).toMatchObject({ have: 1, need: 10 });
    expect(m("first-session")?.achievedAt).toBeDefined();
  });
});
