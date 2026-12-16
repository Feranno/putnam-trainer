import { describe, expect, it } from "vitest";
import { plan } from "../src/plan.ts";
import { fixtureEvents, fixtureText, Log } from "./helpers.ts";

// Approved-source journey (review finding required-training-scenarios): problems shaped like the approved
// AMC and AIME sources, from placement through the week-8 session and re-solve comparison.
const approved = (): Log => {
  const log = new Log("2026-12-07", 19);
  log.events.push(...fixtureEvents("approved-sources"));
  return log;
};

describe("approved-source journey", () => {
  it("ships 16 approved-source problems and none from a private source", () => {
    const rows = fixtureText("approved-sources").split("\n").filter(Boolean).map((l) => JSON.parse(l).problem);
    expect(rows).toHaveLength(16);
    expect(new Set(rows.map((p: { source: string }) => p.source))).toEqual(new Set(["amc12", "aime"]));
  });

  it("placement on approved problems opens algebra at level 3 and plans a problem from it", () => {
    const log = approved();
    log.add("packet.started", { packetId: "pl", kind: "placement", problemIds: ["amc12a-2020-11", "amc12a-2021-21", "aime-2021-i-11"] });
    for (const id of ["amc12a-2020-11", "amc12a-2021-21", "aime-2021-i-11"]) log.attempt(id, { mode: "placement", minutes: 12 });
    log.add("packet.finished", { packetId: "pl", minutes: 40 });
    const s = log.state();
    expect(s.issues).toEqual([]);
    expect(s.placement.startNodes.algebra).toBe(3);
    expect(s.nodes.find((n) => n.track === "algebra" && n.level === 3)?.status).toBe("unlocked");
    // Leave only approved-source problems in the learner's other tracks, so the plan can only pick from them.
    const approvedIds = new Set(fixtureEvents("approved-sources").map((e) => (e as unknown as { problem: { id: string } }).problem.id));
    for (const p of Object.values(log.state().catalog)) if (!approvedIds.has(p.id) && !log.state().byProblem[p.id]?.length) log.attempt(p.id, { minutes: 3, ...(p.kind === "proof" ? { selfGrade: 8 } : {}) });
    log.day("2026-12-20");
    const planned = plan(log.state(), "2026-12-20").items.flatMap((i) => (i.problemId ? [i.problemId] : i.problemIds ?? []));
    expect(planned.length).toBeGreaterThan(0);
    for (const id of planned) expect(approvedIds.has(id), id).toBe(true);
  });

  it("accepts a level 3 solution only after 30 working minutes and a stuck line", () => {
    const early = approved();
    const a = early.add("attempt.started", { problemId: "aime-2021-i-11" });
    early.tick(29);
    early.add("attempt.finished", { attemptId: a, outcome: "read-solution", stuckOn: "the recurrence" });
    expect(early.state().issues.map((i) => i.code)).toEqual(["solution-too-early"]);

    const ready = approved();
    const b = ready.add("attempt.started", { problemId: "aime-2021-i-11" });
    ready.tick(30);
    ready.add("attempt.finished", { attemptId: b, outcome: "read-solution", stuckOn: "the recurrence" });
    expect(ready.state().issues).toEqual([]);
  });

  it("offers the week-8 session from an intact old Putnam half and records the re-solve comparison", () => {
    const log = approved();
    log.attempt("amc12a-2020-11", { idea: 6, minutes: 9 }); // week 1
    log.openProofGate();
    for (let n = 1; n <= 6; n++) log.addProblem({ id: `putnam-2014-b${n}`, source: "putnam", label: `Putnam 2014 B${n}`, kind: "proof", tracks: ["algebra"], level: 4, rating: 1900 });
    log.day("2027-01-30"); // Saturday of week 8
    log.attempt("amc12a-2020-11", { mode: "resolve", idea: 2, minutes: 4 });
    const s = log.state();
    expect(s.resolveComparisons).toMatchObject([{ problemId: "amc12a-2020-11", thenMinutes: 6, nowMinutes: 2 }]);
    expect(plan(s, "2027-01-30").items.find((i) => i.kind === "session")?.packets).toEqual([
      ["putnam-2014-b1", "putnam-2014-b2", "putnam-2014-b3"],
      ["putnam-2014-b4", "putnam-2014-b5", "putnam-2014-b6"],
    ]);
  });

  it("keeps level 4 locked behind the proof gate until four proofs are graded 8", () => {
    const log = approved();
    for (const n of [2, 3]) log.addProblem({ id: `aime-extra-${n}`, source: "aime", label: `Extra ${n}`, tracks: ["algebra"], level: 3, rating: 1700 });
    for (const id of ["aime-2021-i-11", "aime-extra-2", "aime-extra-3"]) log.attempt(id, { minutes: 15 });
    const l4 = () => log.state().nodes.find((n) => n.track === "algebra" && n.level === 4);
    expect(l4()).toMatchObject({ status: "locked", blockedBy: "proof-gate" });
    for (const p of ["own-proof-01", "own-proof-02", "own-proof-03", "own-proof-04"]) log.attempt(p, { selfGrade: 8 });
    expect(l4()?.status).toBe("unlocked");
  });

  it("takes a learner from a closed gate, with no level 4 Putnam problem planned, to an open gate and a first Putnam solve", () => {
    const log = approved();
    log.addProblem({ id: "putnam-2014-a1", source: "putnam", label: "Putnam 2014 A1", kind: "proof", tracks: ["algebra"], level: 4, rating: 1900 });
    for (const n of [2, 3]) log.addProblem({ id: `aime-extra-${n}`, source: "aime", label: `Extra ${n}`, tracks: ["algebra"], level: 3, rating: 1700 });
    for (const id of ["aime-2021-i-11", "aime-extra-2", "aime-extra-3"]) log.attempt(id, { minutes: 15 });
    log.day("2026-12-21");
    const planned = (): string[] => plan(log.state(), "2026-12-21").items.flatMap((i) => (i.problemId ? [i.problemId] : i.problemIds ?? []));
    expect(planned()).not.toContain("putnam-2014-a1");
    expect(log.state().milestones.find((m) => m.id === "first-putnam-solve")?.achievedAt).toBeUndefined();
    for (const p of ["own-proof-01", "own-proof-02", "own-proof-03", "own-proof-04"]) log.attempt(p, { selfGrade: 8 });
    expect(log.state().nodes.find((n) => n.track === "algebra" && n.level === 4)?.status).toBe("unlocked");
    log.attempt("putnam-2014-a1", { selfGrade: 7, minutes: 60 });
    expect(log.state().milestones.find((m) => m.id === "first-putnam-solve")?.achievedAt).toBeDefined();
  });
});
