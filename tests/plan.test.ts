import { describe, expect, it } from "vitest";
import { dayMinutesFor, plan, type PlanItem } from "../src/plan.ts";
import { CORE_TRACKS, expectedScore } from "../src/rules.ts";
import { replay } from "../src/replay.ts";
import type { State } from "../src/state.ts";
import { content, fixtureEvents, Log, week2State } from "./helpers.ts";

const frontier = (items: PlanItem[]) => items.find((i) => i.kind === "frontier");
const stretch = (items: PlanItem[]) => items.find((i) => i.kind === "stretch");

/**
 * The week-2 log with one unattempted level-3 problem a core track, rated 1365 against ratings near 1335: a 43% chance.
 * The log's own stretch candidates are priced at level 4, behind a hat, so a stretch day needs these.
 */
const week2WithStretch = (): State => {
  const log = new Log();
  log.events.push(...fixtureEvents("added-problems"), ...fixtureEvents("week2"));
  for (const t of CORE_TRACKS) log.addProblem({ id: `own-str-${t}`, label: `Stretch ${t}`, tracks: [t], level: 3, rating: 1365 });
  return replay(log.events, content());
};

/** A learner who placed at level 6 and has three level-6 solves in algebra, so a level-7 node opens once the proof gate does. */
const atLevelSix = (log: Log): Log => {
  log.settings({ experience: "some" }).placeAt(6);
  for (let i = 1; i <= 3; i++) {
    log.addProblem({ id: `own-sess-${i}`, label: `s${i}`, tracks: ["algebra"], level: 6, rating: 1750 });
    log.attempt(`own-sess-${i}`, { minutes: 20 });
  }
  return log;
};

// Spec: "one frontier problem with expected 0.55-0.75 from the least recently practised unlocked track";
// "every other day a stretch problem (0.35-0.5)".
describe("today's plan targets the solve-chance band", () => {
  const state = week2State();
  const days = ["2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14"];

  it.each(days)("%s: the frontier problem sits in 55-75% by the player's own track rating", (day) => {
    const f = frontier(plan(state, day).items);
    expect(f?.problemId).toBeTruthy();
    const p = state.catalog[f?.problemId ?? ""];
    const track = f?.reason.track;
    expect(track && p?.tracks.includes(track)).toBe(true);
    const e = expectedScore(state.ratings[track ?? "algebra"].rating, p?.rating ?? 0);
    expect(e).toBeGreaterThanOrEqual(0.55);
    expect(e).toBeLessThanOrEqual(0.75);
    expect(f?.reason.expected).toBeCloseTo(e, 10);
  });

  it("adds a stretch problem every other day, from a different track than the frontier, in 35-50%", () => {
    const rich = week2WithStretch();
    const withStretch = days.filter((d) => stretch(plan(rich, d).items));
    expect(withStretch).toEqual(["2026-12-10", "2026-12-12", "2026-12-14"]);
    const items = plan(rich, "2026-12-12").items;
    const s = stretch(items);
    expect(s?.reason.track).not.toBe(frontier(items)?.reason.track);
    expect(s?.reason.expected).toBeGreaterThanOrEqual(0.35);
    expect(s?.reason.expected).toBeLessThanOrEqual(0.5);
    expect(s?.reason.code).toBe("stretch");
  });

  it("shows an in-band stretch that does not fit the day as optional extra practice outside the minute budget", () => {
    const rich = week2WithStretch();
    const tight = { ...rich.settings, dailyXpGoal: 30 }; // recall and the 20-minute frontier leave no room for a 20-minute stretch
    const p = plan(rich, "2026-12-10", tight);
    const s = stretch(p.items);
    expect(p.dayMinutes).toBe(30);
    expect(s).toMatchObject({ optional: true, minutes: 20, reason: { code: "stretch" } });
    expect(s?.reason.expected).toBeGreaterThanOrEqual(0.35);
    expect(s?.reason.expected).toBeLessThanOrEqual(0.5);
    expect(s?.reason.track).not.toBe(frontier(p.items)?.reason.track);
    expect(p.items.filter((i) => !i.optional).map((i) => i.kind)).toEqual(["recall", "frontier"]);
    expect(plan(rich, "2026-12-09", tight).items.some((i) => i.kind === "stretch")).toBe(false); // not a stretch day
  });

  it("never serves an attempted problem as frontier or stretch", () => {
    for (const d of days) {
      for (const i of plan(state, d).items.filter((x) => x.kind === "frontier" || x.kind === "stretch")) {
        expect(state.byProblem[i.problemId ?? ""]).toBeUndefined();
      }
    }
  });

  it("stays inside the day's minute budget apart from the mandatory frontier and recall", () => {
    for (const d of days) {
      const p = plan(state, d);
      const optional = p.items.filter((i) => i.kind !== "frontier" && i.kind !== "recall" && !i.optional).reduce((s, i) => s + i.minutes, 0);
      const mandatory = p.items.filter((i) => i.kind === "frontier" || i.kind === "recall").reduce((s, i) => s + i.minutes, 0);
      expect(optional + mandatory <= p.dayMinutes || optional === 0).toBe(true);
    }
    const goal = (dailyXpGoal: number) => ({ weeklyHours: 7, dailyXpGoal, trackFocus: [], sessionDay: 5, startRatings: {} });
    expect([30, 45, 70, 120].map((g) => dayMinutesFor(goal(g)))).toEqual([30, 45, 70, 120]);
    expect(plan(state, days[0] as string).dayMinutes).toBe(state.settings.dailyXpGoal);
  });
});

describe("track interleaving", () => {
  it("starts with the least recently practised track that has a problem in band, then moves on", () => {
    // Analysis is closed until a core level-5 node opens, so the open track practised longest ago is geometry (12-07).
    const first = plan(week2State(), "2026-12-11");
    expect(frontier(first.items)?.reason).toMatchObject({ code: "least-recent-track", track: "geometry" });
    const log = new Log().day("2026-12-11", 19);
    const events = [...fixtureEvents("added-problems"), ...fixtureEvents("week2"), ...log.events];
    log.attempt(frontier(first.items)?.problemId ?? "", { minutes: 15 });
    const after = replay([...events, ...log.events], content());
    const next = frontier(plan(after, "2026-12-12").items)?.reason.track;
    expect(next).not.toBe("geometry");
    expect(next).toBeTruthy();
  });

  it("honours a track focus setting", () => {
    const s = week2State();
    const focused = plan(s, "2026-12-11", { ...s.settings, trackFocus: ["combinatorics"] });
    expect(frontier(focused.items)?.reason.track).toBe("combinatorics");
  });
});

// Spec: "no technique repeated within 3 days".
describe("technique spacing", () => {
  it("skips a problem whose technique was practised in the last three days, then allows it", () => {
    const s = week2State(); // am-gm was practised on 12-08 and 12-09
    const focus = { ...s.settings, trackFocus: ["algebra" as const] };
    const early = frontier(plan(s, "2026-12-10", focus).items);
    const late = frontier(plan(s, "2026-12-12", focus).items);
    expect(early?.problemId).toBe("aops2-ch01-p07");
    expect(late?.problemId).toBe("aops2-ch01-p03");
  });
});

describe("band edges", () => {
  // Placing geometry at level 5 opens analysis and linear algebra at level 5, which lifts a rating below 1600 to 1600. Only
  // analysis then has an open problem in reach: own-ana-01 is rated 1625.
  const onlyAnalysis = (rating: number) => {
    const others = Object.fromEntries(["algebra", "number-theory", "combinatorics", "geometry", "linear-algebra"].map((t) => [t, 1000]));
    return new Log().settings({ startRatings: { ...others, analysis: rating } }).placeAt(5, ["geometry"]).state();
  };
  it.each([
    [1625, "an even chance (50%) is below the band"],
    [1865, "an 80% chance is above the band"],
  ])("serves nothing at analysis rating %i: %s", (rating) => {
    expect(plan(onlyAnalysis(rating), "2026-12-08").items.filter((i) => i.kind === "frontier")).toEqual([]);
  });
  it("serves the problem once the chance is about 61%", () => {
    const f = plan(onlyAnalysis(1700), "2026-12-08").items.find((i) => i.kind === "frontier");
    expect(f?.problemId).toBe("own-ana-01");
    expect(f?.reason.expected).toBeCloseTo(0.606, 3);
  });
});

describe("stretch and frontier edges with one candidate", () => {
  // Rating that gives a stated solve chance against a 2000-rated analysis problem (inverse of the Elo formula). The
  // problem is rated high enough that every rating tested stays above the 1600 an opened analysis node is lifted to.
  const stateWithChance = (chance: number) => {
    const rating = 2000 + 400 * Math.log10(chance / (1 - chance));
    const others = Object.fromEntries(["algebra", "number-theory", "combinatorics", "geometry", "linear-algebra"].map((t) => [t, 1000]));
    const s = new Log().settings({ startRatings: { ...others, analysis: rating } }).placeAt(5, ["geometry"]).state();
    const only = { ...(s.catalog["own-ana-01"] as NonNullable<(typeof s.catalog)[string]>), rating: 2000 };
    return { ...s, catalog: { "own-ana-01": only } };
  };
  const kinds = (chance: number): string[] => plan(stateWithChance(chance), "2026-12-08").items.map((i) => i.kind);
  it.each([
    [0.3, []],
    [0.34, []],
    [0.36, ["stretch"]],
    [0.49, ["stretch"]],
    [0.52, []],
    [0.54, []],
    [0.56, ["frontier"]],
    [0.74, ["frontier"]],
    [0.76, []],
  ])("a %f chance serves %j on a stretch day", (chance, expected) => {
    expect(kinds(chance)).toEqual(expected);
  });
});

describe("when nothing fits", () => {
  it("serves no out-of-band problem and says why", () => {
    const log = new Log();
    log.settings({ startRatings: { algebra: 1000, "number-theory": 1000, combinatorics: 1000, geometry: 1000, analysis: 1000, "linear-algebra": 1000 } });
    log.addProblem({ id: "own-reach-1", label: "Out of reach", tracks: ["algebra"], level: 1, rating: 1075 }); // an open node's only problem: a 39% chance
    const p = plan(log.state(), "2026-12-07");
    expect(p.items.filter((i) => i.kind === "frontier")).toEqual([]);
    expect(p.notices.join(" ")).toContain("55-75%");
  });
});

// Spec: "no daily streaks and no speed points".
describe("no streaks or speed", () => {
  it("has no streak, speed or points field anywhere in the plan or state", () => {
    const s = week2State();
    const text = JSON.stringify([plan(s, "2026-12-10"), s.milestones, s.ratings]).toLowerCase();
    expect(text).not.toMatch(/streak|speed|points|leaderboard/);
  });
});

// PUT-5 item 4: every item carries a reason.
describe("reasons", () => {
  it("attaches a coded reason with expected chance and track to every item", () => {
    const s = week2WithStretch();
    const items = plan(s, "2026-12-10", { ...s.settings, trackFocus: ["algebra", "number-theory", "combinatorics", "geometry"] }).items;
    expect(items.map((i) => i.reason.code)).toEqual(["exam", "recall", "miss-response", "least-recent-track", "stretch"]);
    for (const i of items) expect(i.reason.detail.length).toBeGreaterThan(10);
    expect(items.find((i) => i.kind === "rewrite")).toMatchObject({ problemId: "own-proof-04", reason: { code: "miss-response", track: "algebra" } });
    expect(items.find((i) => i.kind === "recall")?.reason).toMatchObject({ expected: null, track: null });
  });

  it("returns parked and hinted problems with their own reasons once due", () => {
    const log = new Log().settings({ experience: "some", dailyXpGoal: 90 }).placeAt(5, ["number-theory"]); // room for the 30-minute parked problem beside the follow-ups
    log.attempt("own-nt-03", { outcome: "parked", minutes: 35 });
    log.attempt("own-nt-01", { hints: [[1, 10]], minutes: 15 });
    const items = plan(log.state(), "2026-12-21").items;
    expect(items.find((i) => i.kind === "parked")?.reason.code).toBe("parked-return");
    expect(items.find((i) => i.kind === "resolve")?.reason.code).toBe("resolve-due");
  });

  it("offers a proof rewrite on stretch days when a proof graded under 8 is waiting", () => {
    const log = new Log();
    log.attempt("own-proof-04", { selfGrade: 6 });
    log.day("2026-12-08");
    const items = plan(log.state(), "2026-12-08").items;
    expect(items.find((i) => i.kind === "rewrite")?.reason).toMatchObject({ code: "proof-rewrite", track: "algebra" });
  });
});

// Spec: "From week 8, one 90-minute session a week: an old Putnam half split into two packets of three."
describe("weekly 90-minute session", () => {
  const withPutnamHalf = (): Log => {
    const log = atLevelSix(new Log("2026-12-07")).openProofGate();
    for (let slot = 1; slot <= 6; slot++) {
      const rating = slot <= 2 ? 1900 : slot <= 4 ? 2050 : 2200;
      log.addProblem({ id: `putnam-2020-a${slot}`, source: "putnam", label: `Putnam 2020 A${slot}`, kind: "proof", tracks: ["algebra"], level: slot <= 2 ? 7 : slot <= 4 ? 8 : 9, rating });
    }
    return log;
  };

  it("is not offered before week 8", () => {
    const s = withPutnamHalf().state();
    expect(plan(s, "2027-01-23").items.some((i) => i.kind === "session")).toBe(false); // Saturday of week 7
  });

  it("is offered from the session day of week 8 as two packets of three from one Putnam half", () => {
    const s = withPutnamHalf().state();
    expect(plan(s, "2027-01-29").items.some((i) => i.kind === "session")).toBe(false); // Friday, before session day
    const items = plan(s, "2027-01-30").items; // Saturday of week 8
    expect(items.find((i) => i.kind === "session")).toMatchObject({
      minutes: 90,
      packets: [
        ["putnam-2020-a1", "putnam-2020-a2", "putnam-2020-a3"],
        ["putnam-2020-a4", "putnam-2020-a5", "putnam-2020-a6"],
      ],
      reason: { code: "session" },
    });
    expect(plan(s, "2027-01-30").week).toBe(8);
  });

  it("waits for a level-7 node and says how many qualifying proofs are missing", () => {
    const log = atLevelSix(new Log("2026-12-07"));
    log.attempt("own-proof-01", { selfGrade: 8, minutes: 20 });
    for (let slot = 1; slot <= 6; slot++) log.addProblem({ id: `putnam-2020-a${slot}`, source: "putnam", label: `Putnam 2020 A${slot}`, kind: "proof", tracks: ["algebra"], level: 7, rating: 1900 });
    const p = plan(log.state(), "2027-01-30");
    expect(p.items.some((i) => i.kind === "session")).toBe(false);
    expect(p.notices).toContain("The weekly session waits for a level-7 node to open: it needs the proof gate (1 of 4 written proofs graded 8 or more) and three solves in the level-6 node to its left.");
    log.openProofGate();
    expect(plan(log.state(), "2027-01-30").items.some((i) => i.kind === "session")).toBe(true);
  });

  it("is not offered again in a week where a session already finished", () => {
    const log = withPutnamHalf();
    log.day("2027-01-30");
    const ids = [1, 2, 3, 4, 5, 6].map((n) => `putnam-2020-a${n}`);
    log.add("packet.started", { packetId: "s1", kind: "session", problemIds: ids });
    for (const id of ids) log.attempt(id, { mode: "session", minutes: 15, outcome: "partial", selfGrade: 2 });
    log.add("packet.finished", { packetId: "s1", minutes: 90 });
    const s = log.state();
    expect(plan(s, "2027-01-31").items.some((i) => i.kind === "session")).toBe(false);
    expect(plan(s, "2027-02-06").items.some((i) => i.kind === "session")).toBe(false); // the following Saturday has no unattempted half left
    expect(plan(s, "2027-02-06").notices.join(" ")).toContain("weekly session");
  });
});
