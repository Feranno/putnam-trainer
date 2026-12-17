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
    log.addProblem({ id: "own-l1-01", label: "Level 1", tracks: ["algebra"], level: 1, rating: 1000 });
    log.attempt("own-proof-01", { outcome: "partial", selfGrade: 7 });
    log.attempt("own-proof-04", { outcome: "partial", selfGrade: 9 });
    log.attempt("own-l1-01");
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

  it("does not credit a Putnam solve for a proof marked solved with a grade under 8", () => {
    const log = new Log();
    log.attempt("putnam-2019-a1", { selfGrade: 2, minutes: 60 });
    let m = log.state().milestones;
    expect(m.find((x) => x.id === "first-putnam-attempt")?.achievedAt).toBeDefined();
    expect(m.find((x) => x.id === "first-putnam-solve")?.achievedAt).toBeUndefined();
    log.attempt("putnam-2019-a1", { selfGrade: 8, minutes: 60 });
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
    [3, 10, true],
    [4, 14.9, false],
    [4, 15, true],
    [6, 15, true],
    [7, 29.9, false],
    [7, 30, true],
    [9, 30, true],
  ])("level %i hint at %f working minutes: %s", (level, minutes, allowed) => {
    expect(canRevealHint(level, minutes)).toBe(allowed);
  });

  it.each([
    [1, 19, "fine", false, ["time"]],
    [1, 20, "fine", true, []],
    [1, 20, "  ", false, ["stuck-line"]],
    [3, 20, undefined, false, ["stuck-line"]],
    [4, 29, undefined, false, ["time", "stuck-line"]],
    [4, 30, "I cannot bound the sum", true, []],
    [7, 59, "I cannot bound the sum", false, ["time"]],
    [7, 60, "I cannot bound the sum", true, []],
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

  it("offers a partial proof and a completed low-grade proof a revision", () => {
    const log = new Log();
    log.attempt("own-proof-01", { outcome: "partial", selfGrade: 5 });
    log.attempt("own-proof-04", { selfGrade: 6 });
    log.day("2026-12-08");
    const rewrites = plan(log.state(), "2026-12-08", { ...log.state().settings, dailyXpGoal: 120 }).items.filter((i) => i.kind === "rewrite");
    expect(rewrites.map((r) => r.reason.detail)).toEqual([expect.stringContaining("revise the write-up")]);
  });
});

// Review finding plan-followup-admission: a follow-up that does not fit never hides one that does.
describe("plan admission by remaining minutes", () => {
  it("offers a short due re-solve when an earlier-due one is too long for the day", () => {
    const log = new Log().settings({ dailyXpGoal: 30 }); // a 45-minute level-7 problem does not fit, a 20-minute level-2 one does
    log.addProblem({ id: "own-long", label: "Long", tracks: ["algebra"], level: 7, rating: 1900 });
    log.addProblem({ id: "own-short", label: "Short", tracks: ["algebra"], level: 2, rating: 1100 });
    log.attempt("own-long", { outcome: "read-solution", minutes: 60 });
    log.attempt("own-short", { outcome: "read-solution", minutes: 12 });
    const items = plan(log.state(), "2026-12-22").items.filter((i) => i.kind === "resolve");
    expect(items.map((i) => i.problemId)).toEqual(["own-short"]);
  });
});

// Review findings weekly-session-resume and session-packet-idempotence: one session, two packets, recorded once.
describe("weekly session resume", () => {
  const ids = (year: number) => [1, 2, 3, 4, 5, 6].map((n) => `putnam-${year}-a${n}`);
  const setup = (): Log => {
    const log = new Log("2026-12-07").settings({ experience: "some" }).placeAt(6).openProofGate();
    for (let i = 1; i <= 3; i++) {
      log.addProblem({ id: `own-sess-${i}`, label: `s${i}`, tracks: ["algebra"], level: 6, rating: 1750 });
      log.attempt(`own-sess-${i}`, { minutes: 20 });
    }
    for (const year of [2019, 2020]) for (const [i, id] of ids(year).entries()) log.addProblem({ id, source: "putnam", label: `P ${id}`, kind: "proof", tracks: ["algebra"], level: i < 2 ? 7 : i < 4 ? 8 : 9, rating: i < 2 ? 1900 : i < 4 ? 2050 : 2200 });
    log.day("2027-01-30");
    return log;
  };
  const session = (log: Log, today: string) => plan(log.state(), today).items.find((i) => i.kind === "session");

  it("resumes the same packet from an equivalent copy of the state", () => {
    const log = setup();
    log.add("packet.started", { packetId: "s1", kind: "session", problemIds: ids(2020) });
    log.attempt(ids(2020)[0] as string, { mode: "session", minutes: 15, outcome: "partial", selfGrade: 2 });
    const s = log.state();
    const copy = structuredClone(s);
    expect(plan(copy, "2027-02-08").items.find((i) => i.kind === "session")).toEqual(plan(s, "2027-02-08").items.find((i) => i.kind === "session"));
    expect(plan(copy, "2027-02-08").items.find((i) => i.kind === "session")).toMatchObject({ packetId: "s1" });
  });

  it("keeps offering the recorded half's unattempted problems after packet one, even with another intact half", () => {
    const log = setup();
    expect(session(log, "2027-01-30")?.problemIds).toEqual(ids(2020)); // newest year first
    log.add("packet.started", { packetId: "s1", kind: "session", problemIds: ids(2020) });
    for (const id of ids(2020).slice(0, 3)) log.attempt(id, { mode: "session", minutes: 15, outcome: "partial", selfGrade: 2 });
    expect(session(log, "2027-01-30")).toMatchObject({ packets: [[], ids(2020).slice(3)], minutes: 90 });
  });

  it("keeps the recorded session on the plan on another day and week, with an unfinished attempt still listed", () => {
    const log = setup();
    log.add("packet.started", { packetId: "s1", kind: "session", problemIds: ids(2020) });
    log.attempt(ids(2020)[0] as string, { mode: "session", minutes: 15, outcome: "partial", selfGrade: 2 });
    log.add("attempt.started", { problemId: ids(2020)[1] as string, mode: "session" }); // started, not finished
    log.day("2027-02-08"); // the next Monday, before the session day
    expect(session(log, "2027-02-08")).toMatchObject({ packetId: "s1", packets: [ids(2020).slice(1, 3), ids(2020).slice(3)] });
  });

  it("counts a session-mode attempt across time offsets but not a learn-mode or placement attempt of the same problems", () => {
    const log = setup();
    // The packet starts at 01:00 UTC on 30 Jan; an attempt at 08:00 -08:00 (16:00 UTC) is later, though its text sorts earlier.
    log.raw({ id: "p1", at: "2027-01-30T10:00:00+09:00", type: "packet.started", packetId: "s1", kind: "session", problemIds: ids(2020) });
    log.raw({ id: "a1", at: "2027-01-30T08:00:00-08:00", type: "attempt.started", problemId: ids(2020)[0], mode: "session" });
    log.raw({ id: "a2", at: "2027-01-30T08:30:00-08:00", type: "attempt.finished", attemptId: "a1", outcome: "partial", selfGrade: 3 });
    log.raw({ id: "a3", at: "2027-01-30T08:40:00-08:00", type: "attempt.started", problemId: ids(2020)[1], mode: "learn" });
    log.raw({ id: "a4", at: "2027-01-30T08:50:00-08:00", type: "attempt.finished", attemptId: "a3", outcome: "partial", selfGrade: 3 });
    log.raw({ id: "a5", at: "2027-01-30T09:00:00-08:00", type: "attempt.started", problemId: ids(2020)[2], mode: "placement" });
    log.raw({ id: "a6", at: "2027-01-30T09:10:00-08:00", type: "attempt.finished", attemptId: "a5", outcome: "partial", selfGrade: 3 });
    const s = log.state();
    expect(s.attempts["a1"]?.packetId).toBe("s1");
    expect(s.attempts["a3"]?.packetId).toBeUndefined();
    expect(s.attempts["a5"]?.packetId).toBeUndefined();
    expect(session(log, "2027-02-08")?.packets).toEqual([ids(2020).slice(1, 3), ids(2020).slice(3)]);
  });

  it("keeps a finish action when every problem is finished but the session is not", () => {
    const log = setup();
    log.add("packet.started", { packetId: "s1", kind: "session", problemIds: ids(2020) });
    for (const id of ids(2020)) log.attempt(id, { mode: "session", minutes: 15, outcome: "partial", selfGrade: 2 });
    expect(session(log, "2027-02-08")).toMatchObject({ packetId: "s1", packets: [[], []], minutes: 0 });
    log.add("packet.finished", { packetId: "s1", minutes: 90 });
    expect(session(log, "2027-02-09")).toBeUndefined();
  });

  it("does not reoffer the session in its week after the packet is finished, though another half is intact", () => {
    const log = setup();
    log.add("packet.started", { packetId: "s1", kind: "session", problemIds: ids(2020) });
    for (const id of ids(2020)) log.attempt(id, { mode: "session", minutes: 15, outcome: "partial", selfGrade: 2 });
    log.add("packet.finished", { packetId: "s1", minutes: 90 });
    expect(session(log, "2027-01-31")).toBeUndefined();
  });

  it("records a session once when its start and finish are written again with new event ids", () => {
    const log = setup();
    log.add("packet.started", { packetId: "s1", kind: "session", problemIds: ids(2020) });
    log.attempt(ids(2020)[0] as string, { mode: "session", minutes: 15, outcome: "partial", selfGrade: 2 });
    log.add("packet.finished", { packetId: "s1", minutes: 90 });
    const finishedAt = log.state().packets["s1"]?.finishedAt;
    log.day("2027-02-09");
    log.add("packet.started", { packetId: "s1", kind: "session", problemIds: ids(2019) });
    log.add("packet.finished", { packetId: "s1", minutes: 90 });
    const s = log.state();
    expect(s.packets["s1"]).toMatchObject({ problemIds: ids(2020), finishedAt });
    expect(s.milestones.find((m) => m.id === "first-session")?.have).toBe(1);
  });
});

// Review finding rewrite-grade-source: cite the grade of the work the learner is asked to revise.
describe("rewrite evidence", () => {
  const rewrite = (log: Log) => {
    log.day("2026-12-08");
    return plan(log.state(), "2026-12-08", { ...log.state().settings, dailyXpGoal: 120 }).items.find((i) => i.kind === "rewrite");
  };
  it("cites the completed grade, not an earlier higher partial grade", () => {
    const log = new Log();
    log.attempt("own-proof-01", { outcome: "partial", selfGrade: 9 });
    log.attempt("own-proof-01", { selfGrade: 6 });
    expect(rewrite(log)?.reason.detail).toBe("proof self-graded 6 of 10: rewrite it toward 8 or more");
  });
  // Source: PUT-47 review: a historical partial already graded 9 keeps the finish-the-write-up advice; a newly recorded low-grade proof gets neutral revision advice.
  it("tells a historical partial graded 9 to finish the write-up, and a partial graded 2 to revise toward 8", () => {
    const high = new Log();
    high.attempt("own-proof-01", { outcome: "partial", selfGrade: 9 });
    high.day("2026-12-08");
    expect(rewrite(high)?.reason.detail).toBe("unfinished proof self-graded 9 of 10: finish the write-up");
    const low = new Log();
    low.attempt("own-proof-01", { outcome: "partial", selfGrade: 2 });
    low.day("2026-12-08");
    expect(rewrite(low)?.reason.detail).toBe("proof self-graded 2 of 10: revise the write-up toward 8 or more");
  });
  it("treats a completed zero as completed, and an unfinished proof as unfinished", () => {
    const done = new Log();
    done.attempt("own-proof-01", { selfGrade: 0 });
    expect(rewrite(done)?.reason.detail).toBe("proof self-graded 0 of 10: rewrite it toward 8 or more");
    const draft = new Log();
    draft.attempt("own-proof-01", { outcome: "partial", selfGrade: 4 });
    expect(rewrite(draft)?.reason.detail).toBe("proof self-graded 4 of 10: revise the write-up toward 8 or more");
  });
});

// Review finding frontier-budget-priority: an optional follow-up never uses the minutes the daily frontier needs.
describe("daily frontier priority", () => {
  it("keeps the frontier when a rewrite follow-up would use a 30-minute day's minutes", () => {
    const log = new Log().settings({ dailyXpGoal: 30 }).placeAt(2); // a placed learner has L2 open and so has a frontier problem
    log.attempt("own-alg-01", { minutes: 5, missType: "execution" });
    log.day("2026-12-08");
    const p = plan(log.state(), "2026-12-08");
    expect(p.items.map((i) => i.kind)).toContain("frontier");
    expect(p.notices.join(" ")).not.toContain("No unattempted problem");
  });
});

// Captain's choice "free-bridge": analysis and linear algebra have practice only from level 5, so opening it lifts their rating to 1600.
describe("rating after placement for analysis and linear algebra", () => {
  const placed = (solved: boolean): Log => {
    const log = new Log();
    log.add("packet.started", { packetId: "pl", kind: "placement", problemIds: ["own-alg-03", "own-ana-01"] });
    log.attempt("own-alg-03", { mode: "placement", minutes: 10 });
    log.attempt("own-ana-01", { mode: "placement", minutes: 20, outcome: solved ? "solved" : "read-solution" });
    log.add("packet.finished", { packetId: "pl", minutes: 40 });
    return log;
  };

  it("lifts both tracks to 1600 once a core level-5 node opens and records it in the history", () => {
    const s = placed(true).state();
    expect(s.placement.startNodes.analysis).toBe(5);
    expect(s.ratings["linear-algebra"].rating).toBe(1600);
    expect(s.ratings.analysis.rating).toBeGreaterThanOrEqual(1600);
    expect(s.ratingHistory.filter((p) => p.attemptId === undefined).map((p) => p.track)).toContain("linear-algebra");
  });

  it("leaves the other four tracks on the ordinary rating", () => {
    expect(placed(true).state().ratings["number-theory"]).toEqual({ rating: 1300, attempts: 0 });
  });

  it("offers the first level-5 practice of a lifted track as the stretch problem on a stretch day", () => {
    const log = placed(true);
    log.day("2026-12-08");
    const items = plan(log.state(), "2026-12-08", { ...log.state().settings, trackFocus: ["linear-algebra"] }).items;
    expect(items.find((i) => i.kind === "stretch")?.problemId).toMatch(/^own-la-0[12]$/);
  });
});

// Captain's choice "offer-optional-introduction": one optional hint-enabled Putnam problem when none fits.
describe("first Putnam introduction", () => {
  const level7 = (algebraStart?: number): Log => {
    const log = new Log().settings(algebraStart ? { startRatings: { algebra: algebraStart } } : {}).openProofGate();
    for (const n of [1, 2, 3]) log.addProblem({ id: `own-l6-${n}`, label: `L6 ${n}`, tracks: ["algebra"], level: 6, rating: 1700 });
    for (const id of ["own-l6-1", "own-l6-2", "own-l6-3"]) log.attempt(id, { minutes: 15 });
    log.addProblem({ id: "putnam-2014-a1", source: "putnam", label: "Putnam 2014 A1", kind: "proof", tracks: ["algebra"], level: 7, rating: 1900 });
    log.addProblem({ id: "putnam-2014-a2", source: "putnam", label: "Putnam 2014 A2", kind: "proof", tracks: ["algebra"], level: 7, rating: 1950, hints: ["h1", "h2", "h3"] });
    log.day("2026-12-30");
    return log;
  };
  const intro = (log: Log) => plan(log.state(), "2026-12-30", { ...log.state().settings, dailyXpGoal: 120 }).items.filter((i) => i.kind === "putnam-intro");

  it("offers the easiest unlocked Putnam problem that has hints, ahead of a lower-rated unhinted one", () => {
    const log = level7();
    expect(log.state().ratings.algebra.rating).toBeLessThan(1700);
    expect(intro(log)).toMatchObject([{ problemId: "putnam-2014-a2", optional: true, reason: { code: "putnam-intro", track: "algebra", detail: expect.stringContaining("harder than your usual range") } }]);
  });

  // Source: the captain's choice "Leave 2026 out for now, merge the rest": a withheld problem is never the introduction, even when it is the only hinted one.
  it("never offers a withheld Putnam problem as the introduction", () => {
    const offered = (withheld: boolean): string[] => {
      const log = new Log().openProofGate();
      for (const n of [1, 2, 3]) log.addProblem({ id: `own-l6-${n}`, label: `L6 ${n}`, tracks: ["algebra"], level: 6, rating: 1700 });
      for (const id of ["own-l6-1", "own-l6-2", "own-l6-3"]) log.attempt(id, { minutes: 15 });
      log.addProblem({ id: "putnam-2026-a2", source: "putnam", label: "Putnam 2026 A2", kind: "proof", tracks: ["algebra"], level: 7, rating: 1950, hints: ["h1", "h2", "h3"], ...(withheld ? { withheld: true } : {}) });
      log.day("2026-12-30");
      return intro(log).flatMap((i) => (i.problemId ? [i.problemId] : []));
    };
    expect(offered(false)).toEqual(["putnam-2026-a2"]);
    expect(offered(true)).toEqual([]);
  });

  it("offers nothing when no unlocked Putnam problem has hints", () => {
    const log = new Log().openProofGate();
    for (const n of [1, 2, 3]) log.addProblem({ id: `own-l6-${n}`, label: `L6 ${n}`, tracks: ["algebra"], level: 6, rating: 1700 });
    for (const id of ["own-l6-1", "own-l6-2", "own-l6-3"]) log.attempt(id, { minutes: 15 });
    log.addProblem({ id: "putnam-2014-a1", source: "putnam", label: "P", kind: "proof", tracks: ["algebra"], level: 7, rating: 1900 });
    log.day("2026-12-30");
    expect(intro(log)).toEqual([]);
  });

  it("offers one at a 52% chance, which lies between the stretch and frontier bands, and names the same track and chance", () => {
    const log = new Log().settings({ startRatings: { algebra: 1900 } }).openProofGate();
    for (const n of [1, 2, 3]) log.addProblem({ id: `own-l6-${n}`, label: `L6 ${n}`, tracks: ["algebra"], level: 6, rating: 1700 });
    for (const id of ["own-l6-1", "own-l6-2", "own-l6-3"]) log.attempt(id, { minutes: 15 });
    log.day("2026-12-30");
    const r = log.state().ratings.algebra.rating;
    log.addProblem({ id: "putnam-2014-a3", source: "putnam", label: "P3", kind: "proof", tracks: ["algebra"], level: 7, rating: Math.round(r - 14), hints: ["h1", "h2", "h3"] });
    const [item] = plan(log.state(), "2026-12-31", { ...log.state().settings, dailyXpGoal: 120 }).items.filter((i) => i.kind === "putnam-intro");
    expect(item?.problemId).toBe("putnam-2014-a3");
    expect(item?.reason.track).toBe("algebra");
    expect(item?.reason.expected).toBeCloseTo(0.52, 2);
    expect(item?.reason.detail).toContain("falls outside your usual practice bands");
  });

  it("calls a candidate above the frontier band easier than usual, not harder", () => {
    const log = new Log().settings({ startRatings: { algebra: 2300 } }).openProofGate();
    for (const n of [1, 2, 3]) log.addProblem({ id: `own-l6-${n}`, label: `L6 ${n}`, tracks: ["algebra"], level: 6, rating: 1700 });
    for (const id of ["own-l6-1", "own-l6-2", "own-l6-3"]) log.attempt(id, { minutes: 15 });
    log.day("2026-12-30");
    log.addProblem({ id: "putnam-2014-a3", source: "putnam", label: "P3", kind: "proof", tracks: ["algebra"], level: 7, rating: 1900, hints: ["h1", "h2", "h3"] });
    const [item] = plan(log.state(), "2026-12-31", { ...log.state().settings, dailyXpGoal: 120 }).items.filter((i) => i.kind === "putnam-intro");
    expect(item?.reason.expected).toBeGreaterThan(0.75);
    expect(item?.reason.detail).toContain("easier than your usual range");
  });

  it("offers nothing when an unlocked Putnam problem is already within the stretch band", () => {
    const log = level7(1900); // a problem rated 1900 is a 50% chance: stretch band, though a non-stretch day plans none
    expect(plan(log.state(), "2026-12-31", { ...log.state().settings, dailyXpGoal: 120 }).items.map((i) => i.kind)).not.toContain("putnam-intro");
  });

  it("offers nothing before a Putnam node is unlocked, and nothing once one has been tried", () => {
    const early = new Log();
    early.addProblem({ id: "putnam-2014-a1", source: "putnam", label: "P", kind: "proof", tracks: ["algebra"], level: 7, rating: 1900 });
    expect(intro(early)).toEqual([]);
    const log = level7();
    log.attempt("putnam-2014-a1", { selfGrade: 3, minutes: 60 });
    expect(intro(log)).toEqual([]);
  });
});

// Review finding frontier-rotation-budget: the least recently practised track keeps its turn when its problem is long.
describe("frontier rotation under a tight budget", () => {
  it("serves the never-practised 30-minute analysis frontier over a recently practised 20-minute track", () => {
    const log = new Log().settings({ experience: "some", dailyXpGoal: 30 }).placeAt(5, ["geometry"]); // geometry is practised today and has 20-minute problems; analysis opens with it
    log.addProblem({ id: "own-rot-ana", label: "Analysis frontier", tracks: ["analysis"], level: 5, rating: 1530 });
    log.day("2026-12-08");
    const f = plan(log.state(), "2026-12-08").items.find((i) => i.kind === "frontier");
    expect(f?.reason.track).toBe("analysis");
    expect(f?.problemId).toBe("own-rot-ana");
    expect(f?.minutes).toBe(30);
  });
});

// Captain's choice "optional-extra" on the stretch budget: a 45-minute level-7 Putnam stretch against the day's minutes.
describe("a 45-minute Putnam stretch against the day's minutes", () => {
  const log = (): Log => {
    const l = new Log().settings({ experience: "some", startRatings: { algebra: 1900 } }).placeAt(2).openProofGate(); // the other tracks hold the 20-minute frontier
    for (const n of [1, 2, 3]) l.addProblem({ id: `own-l6-${n}`, label: `L6 ${n}`, tracks: ["algebra"], level: 6, rating: 1700 });
    for (const id of ["own-l6-1", "own-l6-2", "own-l6-3"]) l.attempt(id, { minutes: 15 });
    const r = l.state().ratings.algebra.rating;
    l.addProblem({ id: "putnam-2014-a1", source: "putnam", label: "P", kind: "proof", tracks: ["algebra"], level: 7, rating: Math.round(r + 52) }); // a 42.5% chance, the middle of the stretch band
    l.day("2026-12-30");
    return l;
  };
  const stretchOn = (minutes: number) => {
    const s = log().state();
    return plan(s, "2026-12-30", { ...s.settings, dailyXpGoal: minutes }).items.find((i) => i.kind === "stretch");
  };

  it("is optional and unbudgeted on a 60-minute day that holds a 20-minute frontier but not 65 minutes", () => {
    expect(stretchOn(60)).toMatchObject({ problemId: "putnam-2014-a1", minutes: 45, optional: true });
  });

  it("stays a budgeted item on a 75-minute day that holds the frontier and the stretch", () => {
    const item = stretchOn(75);
    expect(item).toMatchObject({ problemId: "putnam-2014-a1", minutes: 45 });
    expect(item?.optional).toBeUndefined();
  });
});
