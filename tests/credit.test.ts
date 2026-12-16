import { describe, expect, it } from "vitest";
import { canOpenSolution, canRevealHint } from "../src/rules.ts";
import { plan } from "../src/plan.ts";
import { replay } from "../src/replay.ts";
import { content, Log } from "./helpers.ts";

const node = (log: Log, track: string, level: number) => log.state().nodes.find((n) => n.track === track && n.level === level);

// Plan: a proof earns credit from its self-grade; only completed solves unlock, pass and open the gate;
// reading the solution scores 0.1.
describe("written-proof credit", () => {
  it("gives an ungraded proof no rating or solve credit and says so", () => {
    const log = new Log();
    const a = log.attempt("own-proof-01"); // solved, no self-grade
    const s = log.state();
    expect(s.attempts[a]?.score).toBeUndefined();
    expect(s.ratings.algebra).toEqual({ rating: 1300, attempts: 0 });
    expect(s.solved["own-proof-01"]).toBeUndefined();
    expect(s.issues.map((i) => i.code)).toEqual(["proof-ungraded"]);
  });

  it("credits a partial proof's grade to the rating but never counts it as a solve", () => {
    const log = new Log();
    log.attempt("own-proof-01", { outcome: "partial", selfGrade: 7 });
    log.attempt("own-proof-04", { outcome: "partial", selfGrade: 9 });
    log.attempt("own-alg-01");
    const s = log.state();
    expect(s.ratings.algebra.attempts).toBe(3);
    expect(node(log, "algebra", 1)?.solves).toBe(1);
    expect(s.proofGate.have).toBe(0);
  });

  it("scores a proof whose solution was read at 0.1 whatever grade it carries, and keeps it out of the gate", () => {
    const log = new Log();
    const a = log.attempt("own-proof-01", { outcome: "read-solution", selfGrade: 9, minutes: 25 });
    const s = log.state();
    expect(s.attempts[a]?.score).toBe(0.1);
    expect(s.proofGate).toMatchObject({ have: 0, open: false });
    expect(s.milestones.find((m) => m.id === "first-proof-8")?.achievedAt).toBeUndefined();
  });

  it("opens the gate on four completed proofs graded 8, not on three plus a partial or a read solution", () => {
    const log = new Log();
    for (const p of ["own-proof-01", "own-proof-02", "own-proof-03"]) log.attempt(p, { selfGrade: 8 });
    log.attempt("own-proof-04", { outcome: "partial", selfGrade: 10 });
    expect(log.state().proofGate.open).toBe(false);
    log.attempt("own-proof-04", { outcome: "read-solution", selfGrade: 10, minutes: 25 });
    expect(log.state().proofGate.open).toBe(false);
    log.attempt("own-proof-04", { selfGrade: 8 });
    expect(log.state().proofGate).toMatchObject({ have: 4, open: true });
  });

  it("does not credit a Putnam solve for a proof marked solved with a grade under 6", () => {
    const log = new Log();
    log.attempt("putnam-2019-a1", { selfGrade: 3, minutes: 60 });
    let m = log.state().milestones;
    expect(m.find((x) => x.id === "first-putnam-attempt")?.achievedAt).toBeDefined();
    expect(m.find((x) => x.id === "first-putnam-solve")?.achievedAt).toBeUndefined();
    log.attempt("putnam-2019-a1", { selfGrade: 6, minutes: 60 });
    m = log.state().milestones;
    expect(m.find((x) => x.id === "first-putnam-solve")?.achievedAt).toBeDefined();
  });

  it("offers a rewrite for a proof that is only graded high as a partial", () => {
    const log = new Log();
    log.attempt("own-proof-04", { outcome: "partial", selfGrade: 9 });
    log.day("2026-12-08");
    expect(plan(log.state(), "2026-12-08").items.find((i) => i.kind === "rewrite")?.reason.code).toBe("proof-rewrite");
  });
});

// Plan: hints open on working time; the solution on twice that, after one line naming where you are stuck.
describe("hint and solution eligibility", () => {
  it.each([
    [1, 9.9, false],
    [1, 10, true],
    [2, 10, true],
    [3, 14.9, false],
    [3, 15, true],
    [4, 29, false],
    [4, 30, true],
  ])("level %i hint at %f working minutes: %s", (level, minutes, allowed) => {
    expect(canRevealHint(level, minutes)).toBe(allowed);
  });

  it.each([
    [1, 19, "fine", false, ["time"]],
    [1, 20, "fine", true, []],
    [1, 20, "  ", false, ["stuck-line"]],
    [3, 29, undefined, false, ["time", "stuck-line"]],
    [4, 60, "I cannot bound the sum", true, []],
  ] as const)("level %i solution at %f working minutes with line %j: allowed %s", (level, minutes, line, allowed, reasons) => {
    expect(canOpenSolution(level, minutes, line)).toEqual({ allowed, reasons });
  });

  it("reports an early or unexplained solution without erasing it", () => {
    const log = new Log();
    const early = log.attempt("own-alg-02", { outcome: "read-solution", minutes: 12 });
    const s = log.state();
    expect(s.issues.map((i) => i.code)).toEqual(["solution-too-early", "solution-without-stuck-line"]);
    expect(s.attempts[early]?.score).toBe(0.1);
    expect(s.attempts[early]?.outcome).toBe("read-solution");
  });

  it("raises no solution issue when working time and the stuck line are both there", () => {
    const log = new Log();
    const id = log.add("attempt.started", { problemId: "own-alg-02" });
    log.tick(25);
    log.add("attempt.finished", { attemptId: id, outcome: "read-solution", stuckOn: "No bound on the product" });
    expect(log.state().issues).toEqual([]);
  });
});

// Ids come from the log, so a valid id may share a name with an inherited property.
describe("ids that look like object properties", () => {
  it("handles constructor as an attempt, packet, card, problem and attempt reference without losing events", () => {
    const log = new Log();
    log.add("attempt.started", { id: "constructor", problemId: "own-alg-01" } as never);
    const s0 = log.state();
    expect(s0.attempts["constructor"]?.problemId).toBe("own-alg-01");
    log.raw({ id: "x-fin", type: "attempt.finished", attemptId: "constructor", outcome: "solved" });
    log.raw({ id: "x-card", type: "review.graded", cardId: "constructor", rating: 3 });
    log.raw({ id: "x-card2", type: "review.graded", cardId: "__proto__", rating: 3 });
    log.raw({ id: "x-pk", type: "packet.finished", packetId: "constructor" });
    log.raw({ id: "x-pk2", type: "attempt.started", problemId: "constructor" });
    log.raw({ id: "x-hint", type: "hint.revealed", attemptId: "tostring", level: 1 });
    const s = log.state();
    expect(s.attempts["constructor"]?.outcome).toBe("solved");
    expect(s.issues.map((i) => i.code)).toEqual(["unknown-card", "unknown-card", "unknown-attempt", "unknown-problem", "unknown-attempt"]);
    expect(Object.getPrototypeOf(s.attempts)).toBeNull();
    expect(replay(log.events, content())).toEqual(s);
  });
});

// Review findings written-proof-eligibility, partial-proof-placement and rewrite-grade-source.
describe("proof credit edge cases", () => {
  it("scores a read-solution proof at 0.1 even when its grade is below 1", () => {
    const log = new Log();
    const a = log.attempt("own-proof-01", { outcome: "read-solution", selfGrade: 0, minutes: 25 });
    expect(log.state().attempts[a]?.score).toBe(0.1);
  });

  it("keeps an ungraded proof's re-solve follow-up and miss response", () => {
    const log = new Log();
    log.attempt("own-proof-01", { outcome: "partial", missType: "execution" });
    const s = log.state();
    expect(s.issues.map((i) => i.code)).toEqual(["proof-ungraded"]);
    expect(s.resolveQueue.map((r) => r.problemId)).toEqual(["own-proof-01"]);
    expect(s.followups.map((f) => f.kind)).toContain("rewrite");
  });

  it("does not let a high partial proof raise the placement start node, while recording its result", () => {
    const log = new Log();
    log.add("packet.started", { packetId: "pl", kind: "placement", problemIds: ["own-proof-03"] });
    log.attempt("own-proof-03", { mode: "placement", outcome: "partial", selfGrade: 9, minutes: 20 });
    const s = log.state();
    expect(s.placement.results).toMatchObject([{ problemId: "own-proof-03", score: 0.9 }]);
    expect(s.placement.startNodes["number-theory"]).toBe(1);
    expect(s.placement.startNodes.combinatorics).toBe(1);
  });

  it("does not offer a read-solution grade as evidence for a rewrite", () => {
    const log = new Log();
    log.attempt("own-proof-01", { outcome: "read-solution", selfGrade: 10, minutes: 25 });
    log.day("2026-12-08");
    expect(plan(log.state(), "2026-12-08").items.filter((i) => i.kind === "rewrite")).toEqual([]);
  });

  it("calls a partial proof unfinished and a completed low-grade proof a rewrite", () => {
    const log = new Log();
    log.attempt("own-proof-01", { outcome: "partial", selfGrade: 5 });
    log.attempt("own-proof-04", { selfGrade: 6 });
    log.day("2026-12-08");
    const rewrites = plan(log.state(), "2026-12-08", { ...log.state().settings, weeklyHours: 20 }).items.filter((i) => i.kind === "rewrite");
    expect(rewrites.map((r) => r.reason.detail)).toEqual([expect.stringContaining("finish the write-up")]);
  });
});

// Review finding plan-followup-admission: a follow-up that does not fit never hides one that does.
describe("plan admission by remaining minutes", () => {
  it("offers a short due re-solve when an earlier-due one is too long for the day", () => {
    const log = new Log().settings({ weeklyHours: 4.5 }); // 45 minutes a day
    log.addProblem({ id: "own-long", label: "Long", tracks: ["algebra"], level: 4, rating: 1900 });
    log.addProblem({ id: "own-short", label: "Short", tracks: ["algebra"], level: 1, rating: 1100 });
    log.attempt("own-long", { outcome: "read-solution", minutes: 60 });
    log.attempt("own-short", { outcome: "read-solution", minutes: 12 });
    const items = plan(log.state(), "2026-12-22").items.filter((i) => i.kind === "resolve");
    expect(items.map((i) => i.problemId)).toEqual(["own-short"]);
  });
});
