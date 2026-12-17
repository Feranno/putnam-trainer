import { describe, expect, it } from "vitest";
import { plan } from "../src/plan.ts";
import { replay } from "../src/replay.ts";
import { LEVEL_RATING_WINDOW, priorRating, TRACKS, type Track } from "../src/rules.ts";
import { Log } from "./helpers.ts";
import { bundledContent } from "../src/bundledContent.ts";

// Source: the approved plan for the weeks 1-8 content (SCR-105) and the captain's choice on the kernel review
// "Add free practice for both tracks and adjust ratings after placement" (PUT-7).
const shipped = bundledContent();
const byId = new Map(shipped.problems.map((p) => [p.id, p]));
const bySource = (s: string) => shipped.problems.filter((p) => p.source === s);

describe("contest problems", () => {
  it("ships about 30 AMC 12 and 50 AIME problems, each with an official key and three hints and no statement", () => {
    expect(bySource("amc12")).toHaveLength(30);
    expect(bySource("aime")).toHaveLength(50);
    for (const p of [...bySource("amc12"), ...bySource("aime")]) {
      expect(p.hints, p.id).toHaveLength(3);
      expect(p.statement, p.id).toBeUndefined();
      expect(p.where, p.id).toMatch(/^https:\/\/artofproblemsolving\.com\/wiki\//);
      if (p.source === "aime") expect(p.answer, p.id).toMatch(/^(0|[1-9]\d{0,2})$/);
      else expect(p.answer, p.id).toMatch(/^[A-E]$/);
    }
  });

  // The plan's priors: AMC 12 #11-20 span 1150-1300, #21-25 span 1300-1600; AIME 1-5 span 1075-1300, 6-10 1375-1600, 11-15 1600-1825.
  it("rates each problem by its contest position, as the plan's priors say", () => {
    for (const p of bySource("amc12")) {
      const n = Number(p.id.split("-").pop());
      const [lo, hi, from, to] = n <= 20 ? [1150, 1300, 11, 20] : [1300, 1600, 21, 25];
      expect(p.rating, p.id).toBeGreaterThanOrEqual(lo);
      expect(p.rating, p.id).toBeLessThanOrEqual(hi);
      expect(Math.abs(p.rating - (lo + ((n - from) * (hi - lo)) / (to - from))), p.id).toBeLessThanOrEqual(75 / 2 + 2.5);
      expect(p.level, p.id).toBe(n <= 20 ? 1 : 2);
    }
    for (const p of bySource("aime")) {
      const n = Number(p.id.split("-").pop());
      const [lo, hi, level] = n <= 5 ? [1075, 1300, 1] : n <= 10 ? [1375, 1600, 2] : [1600, 1825, 3];
      expect(p.rating, p.id).toBeGreaterThanOrEqual(lo);
      expect(p.rating, p.id).toBeLessThanOrEqual(hi);
      expect(p.level, p.id).toBe(level);
    }
  });
});

describe("Putnam catalog", () => {
  const putnam = bySource("putnam");

  it("lists every problem of 1985-2026 by label and link, 12 a year, with no statement", () => {
    expect(putnam).toHaveLength(504);
    const years = new Set(putnam.map((p) => p.id.split("-")[1]));
    expect([...years]).toHaveLength(42);
    for (const p of putnam) {
      expect(p.statement, p.id).toBeUndefined();
      expect(p.where, p.id).toMatch(/^https:\/\/kskedlaya\.org\/putnam-archive\/\d{4}\.pdf$/);
    }
  });

  it("links solutions for 1995-2025 only, since the archive has none before or for 2026", () => {
    for (const p of putnam) {
      const year = Number(p.id.split("-")[1]);
      expect(p.solutionUrl === undefined, p.id).toBe(year < 1995 || year > 2025);
    }
  });

  // Plan: slots 1-2 are 1900, 3-4 are 2050, 5-6 are 2200; from 2026 the slots 1, 2, 3 of each session are 1900, 2050, 2200.
  it("rates by slot for both numberings", () => {
    expect(byId.get("putnam-2019-a2")?.rating).toBe(1900);
    expect(byId.get("putnam-2019-b4")?.rating).toBe(2050);
    expect(byId.get("putnam-2019-a6")?.rating).toBe(2200);
    expect(["a1", "b1", "c1", "d1"].map((s) => byId.get(`putnam-2026-${s}`)?.rating)).toEqual([1900, 1900, 1900, 1900]);
    expect(["a2", "b2", "c2", "d2"].map((s) => byId.get(`putnam-2026-${s}`)?.rating)).toEqual([2050, 2050, 2050, 2050]);
    expect(["a3", "b3", "c3", "d3"].map((s) => byId.get(`putnam-2026-${s}`)?.rating)).toEqual([2200, 2200, 2200, 2200]);
  });

  it("gives hints to the A1, A2, B1 and B2 problems of 2016-2025 and to no other", () => {
    const hinted = putnam.filter((p) => p.hints).map((p) => p.id).sort();
    const expected = [];
    for (let y = 2016; y <= 2025; y++) for (const s of ["a1", "a2", "b1", "b2"]) expected.push(`putnam-${y}-${s}`);
    expect(hinted).toEqual(expected.sort());
  });
});

describe("technique cards", () => {
  it("each has a worked example, known prerequisites, and a ladder whose problems use the technique", () => {
    expect(shipped.techniques).toHaveLength(30);
    const ids = new Set(shipped.techniques.map((t) => t.id));
    for (const t of shipped.techniques) {
      expect(t.example?.problem.length, t.id).toBeGreaterThan(20);
      expect(t.example?.solution.length, t.id).toBeGreaterThan(60);
      expect(t.sources.length, t.id).toBeGreaterThan(0);
      for (const pre of t.prerequisites) expect(ids.has(pre), `${t.id} needs ${pre}`).toBe(true);
      for (const id of Object.values(t.ladder).flat()) expect(byId.get(id)?.techniques, `${t.id} ladder ${id}`).toContain(t.id);
    }
  });

  it("gives every technique a lesson to practise (three problems) and a review (two problems) before any Putnam problem", () => {
    for (const t of shipped.techniques) {
      expect(t.ladder.apply.length, `${t.id} apply`).toBeGreaterThanOrEqual(3);
      expect(t.ladder.choose.length, `${t.id} choose`).toBeGreaterThanOrEqual(2);
      for (const id of [...t.ladder.apply, ...t.ladder.choose, ...t.ladder.combine]) expect(byId.get(id)?.source, id).not.toBe("putnam");
    }
  });

  it("keeps ladders in rising difficulty across rungs", () => {
    for (const t of shipped.techniques) {
      const top = (ids: string[]) => Math.max(0, ...ids.map((i) => byId.get(i)?.rating ?? 0));
      const low = (ids: string[]) => Math.min(Infinity, ...ids.map((i) => byId.get(i)?.rating ?? Infinity));
      expect(top(t.ladder.apply), t.id).toBeLessThanOrEqual(low(t.ladder.choose));
      if (t.ladder.combine.length) expect(top(t.ladder.choose), t.id).toBeLessThanOrEqual(low(t.ladder.combine));
    }
  });

  it("has an example with balanced math delimiters", () => {
    for (const t of shipped.techniques) {
      const text = `${t.example?.problem}\n${t.example?.solution}`.replaceAll("$$", "");
      expect((text.match(/(?<!\\)\$/g) ?? []).length % 2, t.id).toBe(0);
    }
  });
});

describe("roadmap content", () => {
  it("titles every present node and describes weeks 1-8 in order", () => {
    for (const n of shipped.roadmap.nodes.filter((x) => !x.absent)) {
      expect(n.title, `${n.track}:${n.level}`).toBeTruthy();
      expect(n.focus, `${n.track}:${n.level}`).toBeTruthy();
    }
    expect(shipped.roadmap.weeks.map((w) => w.week)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("names a 12-problem placement set that samples all six tracks and reaches level 3", () => {
    const set = shipped.roadmap.placement.map((id) => byId.get(id));
    expect(set).toHaveLength(12);
    expect(new Set(set.flatMap((p) => p?.tracks ?? [])).size).toBe(6);
    expect(Math.max(...set.map((p) => p?.level ?? 0))).toBe(3);
    for (const t of TRACKS) expect(set.filter((p) => p?.tracks.includes(t)).length, t).toBeGreaterThanOrEqual(2);
  });
});

describe("free bridge practice", () => {
  const bridge: Track[] = ["analysis", "linear-algebra"];
  const placementIds = new Set(shipped.roadmap.placement);

  it("keeps ten or more own level 3 problems per bridge track outside the placement set", () => {
    for (const t of bridge) {
      const free = shipped.problems.filter((p) => p.source === "own" && p.level === 3 && p.tracks.includes(t) && !placementIds.has(p.id));
      expect(free.length, t).toBeGreaterThanOrEqual(10);
      for (const p of free) {
        expect(p.rating, p.id).toBeGreaterThanOrEqual(LEVEL_RATING_WINDOW[3][0]);
        expect(p.statement, p.id).toBeTruthy();
        expect(p.answer, p.id).toBeTruthy();
        expect(p.hints, p.id).toHaveLength(3);
      }
    }
  });

  // PUT-7: placement must not use up the free practice before three distinct solves unlock level 4.
  it.each(bridge)("a learner who solved the whole placement set still reaches three new %s solves and unlocks level 4", (track) => {
    const log = new Log();
    log.add("packet.started", { packetId: "pl", kind: "placement", problemIds: shipped.roadmap.placement });
    for (const id of shipped.roadmap.placement) log.attempt(id, { mode: "placement", minutes: 12 });
    log.add("packet.finished", { packetId: "pl", minutes: 150 });
    log.openProofGate();
    const solved: string[] = [];
    let day = new Date("2026-12-14T12:00:00Z");
    for (let i = 0; i < 40 && solved.length < 3; i++) {
      const date = day.toISOString().slice(0, 10);
      log.day(date);
      const s = replay(log.events, shipped);
      const frontier = plan(s, date, { ...s.settings, weeklyHours: 20, trackFocus: [track] }).items.find((x) => x.kind === "frontier");
      if (frontier?.problemId) {
        log.attempt(frontier.problemId, { minutes: 12 });
        solved.push(frontier.problemId);
      }
      day = new Date(day.getTime() + 86_400_000);
    }
    const s = replay(log.events, shipped);
    expect(s.issues).toEqual([]);
    expect(solved).toHaveLength(3);
    expect(new Set(solved).size).toBe(3);
    for (const id of solved) {
      expect(placementIds.has(id), id).toBe(false);
      expect(byId.get(id)?.tracks, id).toContain(track);
    }
    expect(s.nodes.find((n) => n.track === track && n.level === 3)?.solves).toBeGreaterThanOrEqual(3);
    expect(s.nodes.find((n) => n.track === track && n.level === 4)?.status).toBe("unlocked");
  });

  it("starts the bridge ratings in the middle of level 3 after placement, so level 3 practice is in band", () => {
    const log = new Log();
    log.add("packet.started", { packetId: "pl", kind: "placement", problemIds: shipped.roadmap.placement });
    for (const id of shipped.roadmap.placement) log.attempt(id, { mode: "placement", minutes: 12 });
    log.add("packet.finished", { packetId: "pl", minutes: 150 });
    const s = replay(log.events, shipped);
    for (const t of bridge) expect(s.ratings[t].rating).toBeGreaterThanOrEqual(1712.5);
    expect(priorRating(5.5)).toBe(1675);
  });
});
