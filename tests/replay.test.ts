import { describe, expect, it } from "vitest";
import { formatDebug } from "../src/debug.ts";
import { loadFromText } from "../src/engine.ts";
import { parseJsonl } from "../src/log.ts";
import { plan } from "../src/plan.ts";
import { isSolve, outcomeLabel, replay } from "../src/replay.ts";
import { content, fixtureEvents, loadWeek2, Log, week2State, week2Text } from "./helpers.ts";

// Spec: "replay is deterministic"; "a malformed line is skipped and reported, never fatal".
describe("replay determinism", () => {
  it("replays the same log to the same state twice, and ignores the order events arrive in", () => {
    const events = [...fixtureEvents("added-problems"), ...fixtureEvents("week2")];
    const a = replay(events, content());
    const b = replay(events, content());
    expect(b).toEqual(a);
    expect(replay([...events].reverse(), content())).toEqual(a);
  });

  it("replays the week-2 fixture to the ratings and queues its attempts imply", () => {
    const s = week2State();
    expect(s.attemptOrder).toHaveLength(13);
    expect(s.issues).toEqual([]);
    expect(s.parked).toEqual([{ problemId: "own-nt-03", since: "2026-12-10", returnOn: "2026-12-17" }]);
    expect(Object.keys(s.cards)).toContain("technique-recurrences");
    expect(s.tricks.map((t) => t.tag)).toContain("shift to remove the gaps");
  });
});

describe("malformed and unknown lines", () => {
  const good = week2Text();
  const base = loadFromText(good, content());

  it("skips and reports garbage, a truncated last line and bad fields; the rest still replays", () => {
    const lines = good.split("\n");
    const truncated = (lines[10] ?? "").slice(0, 40);
    const noise = ["not json at all", truncated, '{"v":1,"id":"zz1","at":"2026-12-08T10:00:00-08:00","type":"hint.revealed","attemptId":"a003","level":7}'].join("\n");
    const dirty = loadFromText(`${good}${noise}`, content());
    expect(dirty.logIssues.map((i) => i.code)).toEqual(["malformed-json", "malformed-json", "malformed-event"]);
    expect(dirty.logIssues.map((i) => i.line)).toEqual([lines.length, lines.length + 1, lines.length + 2]);
    expect(dirty.state).toEqual(base.state);
    expect(dirty.eventCount).toBe(base.eventCount);
  });

  it("reports a duplicate event id once and applies the first copy only", () => {
    const first = good.split("\n")[2] ?? "";
    const dup = loadFromText(`${good}${first}\n`, content());
    expect(dup.state.issues.map((i) => i.code)).toEqual(["duplicate-id"]);
    expect(dup.state.ratings).toEqual(base.state.ratings);
  });

  it("reports events that name an unknown problem or attempt without stopping", () => {
    const log = new Log();
    log.add("attempt.started", { problemId: "own-missing" });
    log.add("attempt.finished", { attemptId: "nope", outcome: "solved" });
    log.attempt("own-alg-01");
    const s = log.state();
    expect(s.issues.map((i) => i.code)).toEqual(["unknown-problem", "unknown-attempt"]);
    expect(s.attemptOrder).toHaveLength(1);
  });

  // PUT-5: a newer app may write event types this version does not know.
  it("ignores well-formed events of an unknown type without reporting them", () => {
    const future = '{"v":1,"id":"f001","at":"2026-12-08T09:00:00-08:00","type":"coach.noted","text":"hello"}\n{"v":2,"id":"f002","at":"2026-12-08T09:00:00-08:00","type":"attempt.started","anything":true}\n';
    const loaded = loadFromText(good + future, content());
    expect(loaded.logIssues).toEqual([]);
    expect(loaded.state.issues).toEqual([]);
    expect(loaded.ignored).toBe(2);
    expect(loaded.state).toEqual(base.state);
    expect(parseJsonl(future).events).toEqual([]);
  });

  it("lists malformed lines on the debug page text", () => {
    const l = loadFromText(`${good}broken line\n`, content());
    const text = formatDebug(l, plan(l.state, "2026-12-10"), "test");
    expect(text).toContain("ISSUES (1)");
    expect(text).toContain(`line ${good.split("\n").length}:`);
  });
});

// PUT-5 items 1-3: first idea, working minutes, rating history.
describe("working time, first idea and rating history", () => {
  it("counts only working minutes for the first idea and hint unlocks", () => {
    const log = new Log();
    const a = log.add("attempt.started", { problemId: "own-alg-02" }); // level 2: hints unlock at 10 minutes
    log.tick(4);
    log.add("attempt.paused", { attemptId: a });
    log.tick(30);
    log.add("attempt.resumed", { attemptId: a });
    log.tick(3);
    log.add("idea.marked", { attemptId: a }); // 4 + 3 working minutes
    log.tick(2);
    log.add("hint.revealed", { attemptId: a, level: 1 }); // 9 working minutes: too early
    log.tick(2);
    log.add("hint.revealed", { attemptId: a, level: 2 }); // 11 working minutes: allowed
    log.tick(1);
    log.add("attempt.finished", { attemptId: a, outcome: "solved" });
    const s = log.state();
    const rec = s.attempts[a];
    expect(rec?.firstIdeaMinutes).toBe(7);
    expect(rec?.hintAtMinutes).toEqual({ 1: 9, 2: 11 });
    expect(rec?.minutes).toBe(12);
    expect(s.issues.map((i) => i.code)).toEqual(["hint-too-early"]);
  });

  it("records every track's rating after each scored attempt", () => {
    const log = new Log();
    const a = log.attempt("own-alg-01", { minutes: 5 });
    const b = log.attempt("own-proof-03", { minutes: 5, selfGrade: 7 });
    const s = log.state();
    expect(s.ratingHistory.map((p) => [p.track, p.attemptId])).toEqual([
      ["algebra", a],
      ["number-theory", b],
      ["combinatorics", b],
    ]);
    expect(s.ratingHistory[0]?.rating).toBe(s.attempts[a]?.updates[0]?.after);
    expect(s.ratingHistory[0]?.at).toBe(s.attempts[a]?.finishedAt);
  });
});

describe("milestones carry progress", () => {
  it("reports have, need and the moment each was reached", () => {
    const s = week2State();
    const m = (id: string) => s.milestones.find((x) => x.id === id);
    expect(m("tricks-10")).toEqual({ id: "tricks-10", label: "10 tricks in your book", have: 8, need: 10 });
    expect(m("placement-done")?.achievedAt).toBe("2026-12-07T21:16:00-08:00");
    expect(m("first-proof-8")).toMatchObject({ have: 1, need: 1, achievedAt: "2026-12-09T19:14:00-08:00" });
    expect(m("week8-resolve")).toMatchObject({ have: 0, need: 6 });
  });

  it("completes the then-versus-now milestone from first-idea times in week 1 versus a later re-solve", () => {
    const log = new Log();
    const probs = ["own-alg-01", "own-alg-02", "own-nt-01", "own-nt-02", "own-comb-01", "own-comb-02"];
    for (const p of probs) log.attempt(p, { idea: 5, minutes: 12, hints: p === "own-alg-02" || p === "own-comb-02" ? [[1, 11]] : [] });
    log.day("2027-01-26");
    for (const p of probs) log.attempt(p, { mode: "resolve", idea: 2, minutes: 8 });
    const s = log.state();
    expect(s.resolveComparisons).toHaveLength(6);
    expect(s.resolveComparisons[0]).toMatchObject({ problemId: "own-alg-01", thenMinutes: 5, nowMinutes: 2 });
    expect(s.milestones.find((m) => m.id === "week8-resolve")).toMatchObject({ have: 6, need: 6 });
  });
});

describe("placement", () => {
  it("opens start nodes at the highest level solved in the placement packet, keeping analysis and linear algebra at L5", () => {
    const s = week2State();
    expect(s.placement.done).toBe(true);
    expect(s.placement.problemIds).toHaveLength(8);
    expect(s.placement.results).toHaveLength(8);
    expect(s.placement.startNodes).toEqual({ algebra: 3, "number-theory": 3, combinatorics: 3, geometry: 3, analysis: 5, "linear-algebra": 5 });
    expect(s.nodes.find((n) => n.track === "geometry" && n.level === 3)?.status).toBe("unlocked");
    expect(s.nodes.find((n) => n.track === "geometry" && n.level === 4)?.status).toBe("locked");
  });

  it("stays open until the packet finishes", () => {
    const log = new Log();
    log.add("packet.started", { packetId: "pl", kind: "placement", problemIds: ["own-alg-01", "own-alg-02"] });
    log.attempt("own-alg-02", { mode: "placement", minutes: 12 });
    const s = log.state();
    expect(s.placement.done).toBe(false);
    expect(s.placement.results).toEqual([{ problemId: "own-alg-02", attemptId: expect.any(String), score: 1 }]);
    expect(s.nodes.find((n) => n.track === "algebra" && n.level === 2)?.status).toBe("locked");
  });
});

describe("loaded fixture", () => {
  it("reads back through the text loader", () => {
    expect(loadWeek2().eventCount).toBe(77);
  });
});

// Source: the captain's strict-grading ruling (PUT-39, PUT-41): a written proof is a solve only at grade 8 or more, as Putnam graders score it.
describe("a written proof as a solve", () => {
  it("labels history by the recorded grade, and never turns a missing grade into a zero", () => {
    const l = new Log();
    const graded = l.attempt("own-proof-01", { selfGrade: 7 });
    const ungraded = l.attempt("own-proof-01");
    const s = l.state();
    const p = s.catalog["own-proof-01"];
    expect(outcomeLabel(s.attempts[graded] as never, p)).toBe("solved, graded 7: not counted as a solve");
    expect(outcomeLabel(s.attempts[ungraded] as never, p)).toBe("solved, no grade: not counted as a solve");
  });

  const nodeSolves = (s: ReturnType<Log["state"]>): number => s.nodes.find((n) => n.track === "number-theory" && n.level === s.catalog["own-proof-03"]!.level)?.solves ?? -1;

  it.each([
    [7, false],
    [8, true],
  ])("grade %i: solve=%s in node solves, the Putnam tally, the placement start node and the rating", (grade, solved) => {
    const log = new Log();
    log.add("packet.started", { packetId: "pl", kind: "placement", problemIds: ["own-proof-03"] });
    const id = log.attempt("own-proof-03", { mode: "placement", selfGrade: grade, minutes: 20 });
    const put = new Log();
    const pid = put.attempt("putnam-2019-a1", { selfGrade: grade, minutes: 60 });
    const s = log.state();
    const p = put.state();
    expect(s.attempts[id]?.score).toBeCloseTo(grade / 10);
    expect(isSolve(s.attempts[id] as never, s.catalog["own-proof-03"] as never)).toBe(solved);
    expect(nodeSolves(s)).toBe(solved ? 1 : 0);
    expect(s.placement.startNodes["number-theory"]).toBe(solved ? s.catalog["own-proof-03"]!.level : 1);
    expect(p.putnam.solved).toEqual(solved ? ["putnam-2019-a1"] : []);
    expect(p.attempts[pid]?.updates[0]?.score).toBeCloseTo(grade / 10);
  });

  it.each([
    [7, 0],
    [8, 1],
  ])("grade %i as the week-8 re-solve gives %i comparison(s)", (grade, comparisons) => {
    const log = new Log("2026-12-07");
    log.attempt("own-proof-01", { selfGrade: 8, idea: 5, minutes: 8 });
    log.day("2027-01-30");
    log.attempt("own-proof-01", { mode: "resolve", selfGrade: grade, idea: 2, minutes: 4 });
    expect(log.state().resolveComparisons).toHaveLength(comparisons);
  });

  it("keeps a proof graded 7 and recorded as solved due for its 14-day re-solve", () => {
    const log = new Log();
    log.attempt("own-proof-01", { selfGrade: 7 });
    expect(log.state().resolveQueue.map((r) => r.problemId)).toEqual(["own-proof-01"]);
    const clean = new Log();
    clean.attempt("own-proof-01", { selfGrade: 8 });
    expect(clean.state().resolveQueue).toEqual([]);
    const ungraded = new Log();
    ungraded.attempt("own-proof-01");
    expect(ungraded.state().resolveQueue.map((r) => r.problemId)).toEqual(["own-proof-01"]);
  });
});

// Source: PUT-41's approved grade_rule answer (the lower of the self-grade and Claude's) and the brief's "a late review rescores on load".
describe("Claude's review of a written proof", () => {
  const review = (log: Log, attemptId: string, grade: number): void => {
    log.add("proof.reviewed", { attemptId, version: 1, grade, verdict: "checked", model: "claude-opus-5-5" });
  };
  it.each([
    [10, 2, 2, false],
    [8, 10, 8, true],
    [10, 9, 9, true],
    [2, 10, 2, false],
  ])("self %i and Claude %i count as %i (solve=%s), even when the review arrives after the attempt finished", (self, claude, counted, solved) => {
    const log = new Log();
    const id = log.attempt("own-proof-03", { selfGrade: self, outcome: self >= 8 ? "solved" : "partial", minutes: 20 });
    const before = log.state();
    expect(before.attempts[id]?.grade).toBe(self);
    review(log, id, claude);
    const s = log.state();
    const a = s.attempts[id] as never as { grade: number; selfGrade: number; score: number; review: { grade: number } };
    expect(a.selfGrade).toBe(self);
    expect(a.review.grade).toBe(claude);
    expect(a.grade).toBe(counted);
    expect(a.score).toBeCloseTo(counted / 10);
    expect(isSolve(s.attempts[id] as never, s.catalog["own-proof-03"] as never)).toBe(solved);
  });

  it("leaves the self-grade standing when no review exists, and ignores a review of a read solution", () => {
    const log = new Log();
    const id = log.attempt("own-proof-03", { selfGrade: 9, minutes: 20 });
    expect(log.state().attempts[id]?.grade).toBe(9);
    const read = log.attempt("own-proof-03", { outcome: "read-solution", minutes: 20 });
    review(log, read, 10);
    expect(log.state().attempts[read]?.grade).toBeUndefined();
  });
});
