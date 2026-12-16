import { describe, expect, it } from "vitest";
import { Log, week2State } from "./helpers.ts";

// Spec: "14-day re-solves"; "parked problems returning after 7 days"; "FSRS recall cards via ts-fsrs".
describe("re-solve queue", () => {
  it("queues a hinted solve for 14 days later and nothing for a clean solve", () => {
    const log = new Log(); // 2026-12-07
    log.attempt("own-alg-01", { minutes: 5 });
    log.attempt("own-nt-01", { hints: [[1, 10]], minutes: 15 });
    expect(log.state().resolveQueue).toEqual([{ problemId: "own-nt-01", dueDay: "2026-12-21", fromAttempt: expect.any(String) }]);
  });

  it("queues read-solution and partial results too", () => {
    const log = new Log();
    log.attempt("own-alg-02", { outcome: "read-solution", minutes: 25 });
    log.attempt("own-geo-01", { outcome: "partial", minutes: 25 });
    expect(log.state().resolveQueue.map((r) => [r.problemId, r.dueDay])).toEqual([
      ["own-alg-02", "2026-12-21"],
      ["own-geo-01", "2026-12-21"],
    ]);
  });

  it("clears once the problem is attempted again and re-queues from the new result", () => {
    const log = new Log();
    log.attempt("own-nt-01", { hints: [[1, 10]], minutes: 15 });
    log.day("2026-12-21");
    log.attempt("own-nt-01", { mode: "resolve", hints: [[1, 10]], minutes: 15 });
    expect(log.state().resolveQueue.map((r) => r.dueDay)).toEqual(["2027-01-04"]);
    log.day("2027-01-04");
    log.attempt("own-nt-01", { mode: "resolve", minutes: 5 });
    expect(log.state().resolveQueue).toEqual([]);
  });

  it("measures 14 days on the writer's local calendar across a month and year end", () => {
    const log = new Log().day("2026-12-25");
    log.attempt("own-nt-01", { hints: [[1, 10]], minutes: 15 });
    expect(log.state().resolveQueue[0]?.dueDay).toBe("2027-01-08");
  });
});

describe("parked problems", () => {
  it("return seven days after parking and leave the list when attempted again", () => {
    const log = new Log().day("2026-12-28");
    log.attempt("own-nt-03", { outcome: "parked", minutes: 35 });
    expect(log.state().parked).toEqual([{ problemId: "own-nt-03", since: "2026-12-28", returnOn: "2027-01-04" }]);
    expect(log.state().resolveQueue).toEqual([]);
    log.day("2027-01-04");
    log.attempt("own-nt-03", { minutes: 40, hints: [[1, 15]] });
    expect(log.state().parked).toEqual([]);
  });

  it("gives a parked attempt no rating change and no attempt count", () => {
    const log = new Log();
    log.attempt("own-nt-03", { outcome: "parked", minutes: 35 });
    const s = log.state();
    expect(s.ratings["number-theory"]).toEqual({ rating: 1300, attempts: 0 });
    expect(s.ratingHistory).toEqual([]);
  });
});

describe("recall cards", () => {
  it("creates a first-move card from the journal, due the next day", () => {
    const log = new Log();
    log.journal(log.attempt("own-nt-01"), "find the cycle", "List powers of 7 mod 5");
    const c = log.state().cards["first-move-own-nt-01"];
    expect(c).toMatchObject({ kind: "first-move", problemId: "own-nt-01", answer: "List powers of 7 mod 5", dueDay: "2026-12-08", reviews: 0 });
  });

  it("does not create a card from a journal with no first move", () => {
    const log = new Log();
    log.journal(log.attempt("own-nt-01"), "find the cycle", "  ");
    expect(log.state().cards).toEqual({});
  });

  // The fixture reviews two cards on 2026-12-10: one Good, one Easy. ts-fsrs keeps a Good first review
  // in short-term learning (due again within the day) and sends an Easy first review out for days.
  it("schedules reviews with ts-fsrs: Good on a new card stays in learning, Easy graduates it", () => {
    const s = week2State();
    const good = s.cards["first-move-own-alg-01"];
    const easy = s.cards["first-move-own-nt-01"];
    expect(good?.reviews).toBe(1);
    expect(good?.dueDay).toBe("2026-12-10");
    expect(easy?.reviews).toBe(1);
    expect(easy?.dueDay).toBe("2026-12-18");
  });

  it("is deterministic across replays (no FSRS fuzz)", () => {
    expect(week2State().cards).toEqual(week2State().cards);
  });
});
