import { describe, expect, it } from "vitest";
import { plan } from "../src/plan.ts";
import { replay } from "../src/replay.ts";
import { exercisesReached, nodeOpenFor } from "../src/skills.ts";
import { CALIBRATED_FIRST_LEVEL, CORE_TRACKS, LEVEL_RATING_WINDOW, PROOF_GATE_GRADE, priorRating, TRACKS, type Track } from "../src/rules.ts";
import { buildQuiz } from "../src/quiz.ts";
import { nextPlacementProblem } from "../src/placement.ts";
import { Log, SHIPPED_GATE_PROOFS } from "./helpers.ts";
import { bundledContent } from "../src/bundledContent.ts";

// Source: the approved plan for the weeks 1-8 content (SCR-105) and the captain's choice on the kernel review
// "Add free practice for both tracks and adjust ratings after placement" (PUT-7).
const shipped = bundledContent();
const byId = new Map(shipped.problems.map((p) => [p.id, p]));
const bySource = (s: string) => shipped.problems.filter((p) => p.source === s);

// Source: PUT-23's approved plan, content part: "AMC 8/10/12 and AIME: where = https://live.poshenloh.com/past-contests/{contest}/{year}{A|B|I|II}/problem/{n};
// solution = the AoPS Wiki problem page", and the AoPS section ranges for the priors, "AMC 8 1-12 at 1-1.5, 13-25 at 1.25-2.5; AMC 10 1-10 at 1-2,
// 11-20 at 1.5-2.5, 21-25 at 2.5-4; AMC 12 1-10 at 1-2, 11-20 at 2.5-3.5, 21-25 at 3-5; AIME 1-5 at 1.5-3, 6-9 at 3-4.5, 10-12 at 4.5-5.5, 13-15 at 5.5-6.5".
const SECTIONS: Record<string, [number, number, number, number][]> = {
  amc8: [[1, 12, 1, 1.5], [13, 25, 1.25, 2.5]],
  amc10: [[1, 10, 1, 2], [11, 20, 1.5, 2.5], [21, 25, 2.5, 4]],
  amc12: [[1, 10, 1, 2], [11, 20, 2.5, 3.5], [21, 25, 3, 5]],
  aime: [[1, 5, 1.5, 3], [6, 9, 3, 4.5], [10, 12, 4.5, 5.5], [13, 15, 5.5, 6.5]],
};
const CONTEST_URL = /^https:\/\/live\.poshenloh\.com\/past-contests\/(amc8|amc10|amc12|aime)\/(\d{4})(A|B|I|II)?\/problem\/(\d+)$/;
const WIKI_URL = /^https:\/\/artofproblemsolving\.com\/wiki\/index\.php\/(\d{4})_(AMC_8|AMC_10[AB]|AMC_12[AB]|AIME_I{1,2})_Problems\/Problem_(\d+)$/;

// A grade under the gate's keeps a quiz test from opening the gate by accident.
// A proof earns no rating or solve credit without a self-grade, and the shipped handout problems are mostly proofs.
const solving = (id: string, opts: Record<string, unknown>, grade = PROOF_GATE_GRADE) => (byId.get(id)?.kind === "proof" ? { ...opts, selfGrade: grade } : opts);

describe("contest problems", () => {
  const contests = ["amc8", "amc10", "amc12", "aime"] as const;
  const contestProblems = contests.flatMap((c) => bySource(c));

  it("links each problem to Loh's page and the AoPS Wiki solution of the same contest, year and number, with a key, three hints unless it is on an exam paper, and no statement", () => {
    expect(contestProblems.length).toBeGreaterThan(400);
    for (const p of contestProblems) {
      const m = CONTEST_URL.exec(p.where);
      expect(m, p.id).toBeTruthy();
      const [, contest, year, half, n] = m as RegExpExecArray;
      expect(contest, p.id).toBe(p.source);
      const w = WIKI_URL.exec(p.solutionUrl ?? "");
      expect(w, p.id).toBeTruthy();
      expect([w?.[1], w?.[3]], p.id).toEqual([year, n]);
      // The id names the sitting (amc10a-2002-9, aime-2017-i-2, amc8-2002-1); both links must name that contest, year and sitting.
      const [idContest, idYear, idHalf] = p.id.split("-") as [string, string, string];
      const sitting = p.source === "aime" ? (idHalf ?? "").toUpperCase() : p.source === "amc8" ? "" : idContest.slice(-1).toUpperCase();
      expect([p.source === "aime" ? "aime" : idContest.replace(/[ab]$/, ""), idYear, p.source === "amc8" ? undefined : sitting], p.id).toEqual([contest, year, half]);
      const wikiContest = p.source === "amc8" ? "AMC_8" : p.source === "aime" ? `AIME_${sitting}` : `${p.source.toUpperCase().replace("AMC", "AMC_")}${sitting}`;
      expect(p.solutionUrl, p.id).toBe(`https://artofproblemsolving.com/wiki/index.php/${year}_${wikiContest}_Problems/Problem_${n}`);
      expect(p.id.endsWith(`-${n}`), p.id).toBe(true);
      expect(p.label, p.id).toContain(`Problem ${n}`);
      expect(p.where, p.id).not.toBe(p.solutionUrl);
      expect(half === undefined, p.id).toBe(contest === "amc8");
      expect(p.kind, p.id).toBe("answer");
      if (p.source === "aime") expect(p.answer, p.id).toMatch(/^(0|[1-9]\d{0,2})$/);
      else expect(p.answer, p.id).toMatch(/^[A-E]$/);
      if (!p.exam) expect(p.hints, p.id).toHaveLength(3);
      expect(Object.keys(p), p.id).not.toContain("statement");
    }
  });

  it("places each problem inside its section's AoPS range by Loh's rating, and records that rating and its read date", () => {
    for (const p of contestProblems) {
      const n = Number(p.where.split("/").pop());
      const [, , lo, hi] = (SECTIONS[p.source] as [number, number, number, number][]).find(([from, to]) => n >= from && n <= to) as [number, number, number, number];
      expect(p.rating, p.id).toBeGreaterThanOrEqual(priorRating(lo));
      expect(p.rating, p.id).toBeLessThanOrEqual(priorRating(hi));
      expect(p.rating, p.id).toBeGreaterThan(LEVEL_RATING_WINDOW[p.level][0] - 1);
      expect(p.rating, p.id).toBeLessThanOrEqual(LEVEL_RATING_WINDOW[p.level][1]);
      expect(p.loh?.rating, p.id).toBeGreaterThan(0);
      expect(p.loh?.read, p.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("orders problems of one section by Loh's rating: a harder rating never gets a lower prior", () => {
    for (const c of contests) {
      const probs = bySource(c).filter((p) => p.loh);
      for (const [from, to] of SECTIONS[c] as [number, number, number, number][]) {
        const sec = probs.filter((p) => { const n = Number(p.where.split("/").pop()); return n >= from && n <= to; }).sort((a, b) => (a.loh?.rating ?? 0) - (b.loh?.rating ?? 0));
        for (let i = 1; i < sec.length; i++) expect((sec[i] as typeof sec[0]).rating, `${c} ${from}-${to}`).toBeGreaterThanOrEqual((sec[i - 1] as typeof sec[0]).rating);
      }
    }
  });
});

describe("Putnam catalog", () => {
  const putnam = bySource("putnam");

  // Source: the contest's numbering: A1-A6 and B1-B6 through 2025, and from 2026 four sessions A-D of three problems.
  it("lists exactly the contest's problems of 1985-2026 by label and link, with no statement", () => {
    const expected: string[] = [];
    for (let y = 1985; y <= 2025; y++) for (const part of ["a", "b"]) for (let n = 1; n <= 6; n++) expected.push(`putnam-${y}-${part}${n}`);
    for (const part of ["a", "b", "c", "d"]) for (let n = 1; n <= 3; n++) expected.push(`putnam-2026-${part}${n}`);
    expect(putnam.map((p) => p.id).sort()).toEqual(expected.sort());
    for (const p of putnam) {
      expect(Object.keys(p), p.id).not.toContain("statement");
      expect(p.where, p.id).toBe(`https://kskedlaya.org/putnam-archive/${p.id.split("-")[1]}.pdf`);
    }
  });

  // Source: "Putnam: where = Kedlaya's {Y}.pdf, solution {Y}s.pdf, the MAA official PDF as second link for 2018-2025"; the archive has solutions from 1995.
  // Source: PUT-30's review: the 2012 and 2014 Kage papers get a free statement-only copy that opens with a valid certificate, not the solutions.
  const KAGE_COPY: Record<string, string> = {
    "2012": "https://web.archive.org/web/20260606013234/https://kskedlaya.org/putnam-archive/2012.pdf",
    "2014": "https://www.karlin.mff.cuni.cz/~barta/contests/Putnam2014.pdf",
  };
  it("links Kedlaya's solutions from 1995, the MAA's own PDF for 2018-2025, and a second statement copy for the two Kage papers, and no other second link", () => {
    for (const p of putnam) {
      const year = Number(p.id.split("-")[1]);
      expect(p.solutionUrl, p.id).toBe(year < 1995 ? undefined : `https://kskedlaya.org/putnam-archive/${year}s.pdf`);
      const kage = String(year) in KAGE_COPY;
      expect(p.officialUrl === undefined, p.id).toBe(!kage && (year < 2018 || year > 2025));
      if (kage) expect(p.officialUrl, p.id).toBe(KAGE_COPY[String(year)]);
      else if (p.officialUrl) expect(p.officialUrl, p.id).toMatch(/^https:\/\/maa\.org\/wp-content\/uploads\/.+\.pdf$/);
    }
  });

  // Source: PUT-30's proof read: every Kedlaya address fails certificate checks, so each statement and solution PDF carries a Web Archive copy of itself.
  // Only the 2026 papers have no snapshot; the 2012 and 2014 statements already have a second copy (officialUrl); the Web Archive holds no snapshot of Kedlaya's 2017 solutions PDF, so that copy is the snapshot of the MAA's own 2017 PDF.
  it("gives every Kedlaya PDF a Web Archive copy of that same PDF, except the 2026 papers", () => {
    const copyOf = (copy: string | undefined, original: string): boolean => {
      const m = /^https:\/\/web\.archive\.org\/web\/\d{14}\/(.+)$/.exec(copy ?? "");
      return m?.[1] === original;
    };
    for (const p of putnam) {
      const year = Number(p.id.split("-")[1]);
      const kage = String(year) in KAGE_COPY;
      if (year === 2026 || kage) expect(p.archiveUrl, p.id).toBeUndefined();
      else expect(copyOf(p.archiveUrl, p.where ?? ""), p.id).toBe(true);
      if (year === 2026 || year < 1995) expect(p.solutionArchiveUrl, p.id).toBeUndefined();
      else if (year === 2017) expect(p.solutionArchiveUrl, p.id).toMatch(/^https:\/\/web\.archive\.org\/web\/\d{14}\/https:\/\/maa\.org\/.+2017PutnamProblemsSolutions\.pdf$/);
      else expect(copyOf(p.solutionArchiveUrl, p.solutionUrl ?? ""), p.id).toBe(true);
    }
  });

  // Source: the captain's choice "Leave 2026 out for now, merge the rest": the twelve Putnam 2026 problems keep their IDs but are offered nowhere new
  // until a trusted link to the paper exists, because Kedlaya's 2026 PDF fails certificate checks and has no Web Archive copy.
  it("withholds exactly the twelve Putnam 2026 problems and leaves them out of every ladder, placement list and exam paper", () => {
    const ids = shipped.problems.filter((p) => p.id.startsWith("putnam-2026-")).map((p) => p.id);
    expect(ids).toHaveLength(12);
    for (const id of ids) expect(byId.get(id)?.withheld, id).toBe(true);
    expect(shipped.problems.filter((p) => p.withheld).map((p) => p.id).sort()).toEqual([...ids].sort());
    const named = new Set([
      ...shipped.techniques.flatMap((t) => Object.values(t.ladder).flat()),
      ...shipped.roadmap.placement,
      ...shipped.exams.flatMap((e) => e.problemIds),
    ]);
    for (const id of ids) expect(named.has(id), id).toBe(false);
  });

  // Source: the plan's Putnam priors: AoPS 7, 8, 9 for slots 1-2, 3-4, 5-6, moved -0.5 when half or more of the top scorers scored 10 and +0.5 at 2% or less.
  // The shares are Kedlaya's statistics pages (2019: top 414, A1 207 full marks, A2 290, A6 8; 2024: top 504, A1 449, A2 93, B4 95, A6 and B6 none).
  it("rates by slot, moved a half point by the share of top scorers with full marks", () => {
    const rating = (id: string) => byId.get(id)?.rating;
    expect(rating("putnam-2019-a1")).toBe(1825);
    expect(rating("putnam-2019-a2")).toBe(1825);
    expect(rating("putnam-2019-b4")).toBe(2050);
    expect(rating("putnam-2019-a6")).toBe(2275);
    expect(rating("putnam-2024-a1")).toBe(1825);
    expect(rating("putnam-2024-a2")).toBe(1900);
    expect(rating("putnam-2024-b4")).toBe(2050);
    expect(rating("putnam-2024-b6")).toBe(2275);
    expect(["a1", "b1", "c1", "d1"].map((s) => rating(`putnam-2026-${s}`))).toEqual([1900, 1900, 1900, 1900]);
    expect(["a2", "b2", "c2", "d2"].map((s) => rating(`putnam-2026-${s}`))).toEqual([2050, 2050, 2050, 2050]);
    expect(["a3", "b3", "c3", "d3"].map((s) => rating(`putnam-2026-${s}`))).toEqual([2200, 2200, 2200, 2200]);
  });

  it("keeps each problem at its slot's level whatever the shift", () => {
    for (const p of putnam) {
      const [, y, slot] = p.id.split("-") as [string, string, string];
      const n = Number(slot.slice(1));
      const band = y === "2026" ? n : Math.ceil(n / 2);
      expect(p.level, p.id).toBe(6 + band);
    }
  });

  it("gives hints to the A1, A2, B1 and B2 problems of 2016-2025 and to no other", () => {
    const hinted = putnam.filter((p) => p.hints).map((p) => p.id).sort();
    const expected = [];
    for (let y = 2016; y <= 2025; y++) for (const s of ["a1", "a2", "b1", "b2"]) expected.push(`putnam-${y}-${s}`);
    expect(hinted).toEqual(expected.sort());
  });
});

describe("technique cards", () => {
  // Source: the plan's "each technique gets a level, a teaching link and a worked-example link; add L1-L2 basics": 30 cards plus six basics.
  // Source: PUT-30's review: lesson levels and exercise locks must work together. Mastery takes two correct apply exercises in a row, so a
  // technique taught at level L needs two apply problems of level L or lower (analysis and linear algebra only open at level 5).
  it("has two apply exercises at or below the level it is taught at, so its lesson is never empty", () => {
    for (const t of shipped.techniques) {
      const reached = t.ladder.apply.filter((id) => { const p = byId.get(id); return p && p.level <= t.level && p.tracks.some((x) => t.level >= 5 || !["analysis", "linear-algebra"].includes(x)); });
      expect(reached.length, `${t.id} taught at level ${t.level}`).toBeGreaterThanOrEqual(2);
    }
  });

  // Source: PUT-30's review: lesson readiness must use the nodes a learner actually has open. A learner who has reached only this technique's own
  // track and level (and the first levels of the other tracks) must already reach its two apply exercises, or the lesson would lock after it opens.
  // Analysis and linear algebra open at level 5 through any one core track's level 5, so each core track is tried alone as that bridge.
  it("is ready from the technique's own node alone: two apply exercises are reached with only that node and the ones below it open", () => {
    for (const t of shipped.techniques) {
      const first = t.tracks[0] as Track;
      const calibrated = first === "analysis" || first === "linear-algebra";
      for (const bridge of calibrated ? CORE_TRACKS : [first]) {
        const s = replay([], shipped);
        for (const n of s.nodes) {
          const own = n.track === first && n.level <= t.level;
          const via = calibrated && n.track === bridge && n.level <= CALIBRATED_FIRST_LEVEL;
          if (n.status !== "absent" && (own || via)) n.status = "unlocked";
        }
        expect(nodeOpenFor(s, t), `${t.id} node`).toBe(true);
        expect(exercisesReached(s, t), `${t.id} taught at level ${t.level} on ${first}, opened through ${bridge}`).toBe(true);
      }
    }
  });

  // Source: PUT-30's review: a worked solution is read before the exercises. A numbered Lerma exercise (a label with a number such as 8.2) is
  // never the problem a lesson's worked example solves, so it is not one of the exercises that master the lesson.
  const solvesExercise = (exampleTitle: string, exerciseId: string): boolean => {
    const p = byId.get(exerciseId);
    const num = /\b\d{1,2}\.\d{1,3}\b/.exec(p?.source === "lerma" ? p.label : "")?.[0];
    return !!num && new RegExp(`(^|[ ,(])${num.replace(".", "\\.")}([ ,)]|$)`).test(exampleTitle);
  };

  it("does not use a numbered Lerma exercise as the problem of the same lesson's worked example", () => {
    for (const t of shipped.techniques) for (const id of t.ladder.apply) expect(solvesExercise(t.example.title, id), `${t.id} example vs apply ${id}`).toBe(false);
    // The lesson once taught 8.2 and then asked for it; its example now solves 8.3, which is not among its exercises.
    const lesson = shipped.techniques.find((t) => t.id === "monotone-bounded-sequences")!;
    expect(solvesExercise("Worked solution: Lerma Putnam Training Problems 2023, 8.2 (Putnam 1995, limit of a sequence)", "lerma-train-calc-8-2")).toBe(true);
    expect(solvesExercise(lesson.example.title, "lerma-train-calc-8-2")).toBe(false);
    expect(lesson.example.title).toMatch(/8\.3/);
  });

  // Source: PUT-30's review: the document a lesson's worked example links is not the document its apply exercises are taken from, so reading the
  // example never hands over the solution to a mastering exercise. Compared by address without the page fragment; Lerma's one problem set holds
  // many exercises and is compared by exercise number in the test above.
  const document = (url: string): string => url.replace(/#.*$/, "");
  const exampleIsExerciseSource = (exampleUrl: string, exerciseWhere: string): boolean => document(exampleUrl) === document(exerciseWhere);
  it("does not link a worked example from the document that one of the lesson's apply exercises comes from", () => {
    for (const t of shipped.techniques) for (const id of t.ladder.apply) if (byId.get(id)?.source !== "lerma") expect(exampleIsExerciseSource(t.example.url, byId.get(id)?.where ?? ""), `${t.id} example vs apply ${id}`).toBe(false);
    // Smoothing once linked Chen's inequalities handout as its example and drew its three exercises from that handout's Examples 2.3 to 2.5.
    expect(exampleIsExerciseSource("https://web.evanchen.cc/handouts/Ineq/en.pdf", "https://web.evanchen.cc/handouts/Ineq/en.pdf#page=5")).toBe(true);
    expect(exampleIsExerciseSource("https://web.stanford.edu/~linkewei/pdf/2021_heuristics_ineq.pdf", "https://web.evanchen.cc/handouts/Ineq/en.pdf#page=5")).toBe(false);
  });

  it("each has a teaching link and a worked-example link, known prerequisites, and a ladder whose problems use the technique", () => {
    const ids = new Set(shipped.techniques.map((t) => t.id));
    for (const t of shipped.techniques) {
      for (const link of [t.teach, t.example]) {
        expect(link.title.length, t.id).toBeGreaterThan(5);
        expect(link.url, t.id).toMatch(/^https:\/\/\S+$/);
      }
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

  // Review finding: three rungs were empty, so the planner had nothing to offer at that step of the ladder.
  it("fills every rung of every ladder", () => {
    for (const t of shipped.techniques) for (const [rung, ids] of Object.entries(t.ladder)) expect(ids.length, `${t.id} ${rung}`).toBeGreaterThan(0);
  });

  it("keeps ladders in rising difficulty across rungs", () => {
    for (const t of shipped.techniques) {
      const top = (ids: string[]) => Math.max(0, ...ids.map((i) => byId.get(i)?.rating ?? 0));
      const low = (ids: string[]) => Math.min(Infinity, ...ids.map((i) => byId.get(i)?.rating ?? Infinity));
      expect(top(t.ladder.apply), t.id).toBeLessThanOrEqual(low(t.ladder.choose));
      if (t.ladder.combine.length) expect(top(t.ladder.choose), t.id).toBeLessThanOrEqual(low(t.ladder.combine));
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

  // Review finding: the set must reach level 1, since a placement that starts at level 2 cannot place a beginner. It stops at
  // level 6: level 7 waits behind the proof gate, so a placement can never open it.
  it("names a 12-problem placement set of two per track that spans levels 1 to 6", () => {
    const set = shipped.roadmap.placement.map((id) => byId.get(id));
    expect(set).toHaveLength(12);
    const levels = set.map((p) => p?.level ?? 0);
    expect(Math.min(...levels)).toBe(1);
    expect(Math.max(...levels)).toBe(6);
    for (const t of TRACKS) expect(set.filter((p) => p?.tracks[0] === t), t).toHaveLength(2);
  });
});

describe("free bridge practice", () => {
  const bridge: Track[] = ["analysis", "linear-algebra"];
  const placementIds = new Set(shipped.roadmap.placement);

  // Source: PUT-26's review: the bundled own.yaml problems are removed, not kept beside the linked ones; only bare retired stubs remain so old logs replay.
  it("ships no own records: the old problems exist only as retired stubs, outside every ladder, frontier and listing", () => {
    expect(bySource("own")).toEqual([]);
    expect(shipped.problems.filter((p) => p.id.startsWith("own-") && p.source !== "retired")).toEqual([]);
    const stubs = bySource("retired");
    // The 149 own problems, plus the three contest problems that were practice before the reserved-year and duplicate rules removed them, and the Zhao alias of Putnam 2002 B6 (putnam-2002-b6 is the one canonical id; the alias keeps old attempts readable).
    expect(stubs.filter((p) => p.id.startsWith("own-")).length).toBe(149);
    expect(stubs.filter((p) => !p.id.startsWith("own-")).map((p) => p.id).sort()).toEqual(["aime-2024-ii-13", "aime-2024-ii-14", "amc12b-2014-22", "zhao-a34-linalg-08"]);
    for (const p of stubs) {
      expect(p.ladderOnly, p.id).toBe(true);
      expect(p.answer, p.id).toBeUndefined();
      expect(p.hints, p.id).toBeUndefined();
    }
    for (const t of shipped.techniques) for (const id of [...t.ladder.apply, ...t.ladder.choose]) expect(byId.get(id)?.source, `${t.id} ${id}`).not.toBe("retired");
  });

  // Source: the plan's "analysis and linear algebra: 12 per level at L5-L6 from Lerma, Loh and Zhao".
  it("keeps twelve or more handout problems per bridge track and level 5 or 6, ten of them outside the placement set", () => {
    const handouts = ["lerma", "loh26", "zhao"];
    for (const t of bridge) {
      for (const level of [5, 6]) {
        const all = shipped.problems.filter((p) => handouts.includes(p.source) && p.level === level && p.tracks.includes(t));
        expect(all.length, `${t} L${level}`).toBeGreaterThanOrEqual(12);
        // Placement uses two of them; ten stay free so the placement set cannot use up the practice that unlocks level 4.
        const free = all.filter((p) => !placementIds.has(p.id));
        expect(free.length, `${t} L${level} free`).toBeGreaterThanOrEqual(10);
        for (const p of free) {
          expect(p.rating, p.id).toBeGreaterThanOrEqual(LEVEL_RATING_WINDOW[level as 5 | 6][0]);
          expect(p.hints, p.id).toHaveLength(3);
          expect(p.where, p.id).toMatch(/^https:\/\//);
        }
      }
    }
  });

  // PUT-7: placement must not use up the free practice before three distinct solves unlock level 4.
  it.each(bridge)("a learner who solved the whole placement set still reaches a new %s solve and meets level 6's left-node rule", (track) => {
    const log = new Log();
    log.add("packet.started", { packetId: "pl", kind: "placement", problemIds: shipped.roadmap.placement });
    for (const id of shipped.roadmap.placement) log.attempt(id, solving(id, { mode: "placement", minutes: 12 }));
    log.add("packet.finished", { packetId: "pl", minutes: 150 });
    const solved: string[] = [];
    let day = new Date("2026-12-14T12:00:00Z");
    for (let i = 0; i < 60 && (solved.length < 3 || !replay(log.events, shipped).proofGate.open); i++) {
      const date = day.toISOString().slice(0, 10);
      log.day(date);
      const s = replay(log.events, shipped);
      const today = plan(s, date, { ...s.settings, weeklyHours: 20, trackFocus: [track] });
      // The learner opens the proof gate only through the proofs the planner offers.
      for (const proof of today.items.filter((x) => x.reason.code === "proof-gate")) if (proof.problemId) log.attempt(proof.problemId, { selfGrade: 8, minutes: 20 });
      // The lift to 1600 puts the 1625-1675 bridge problems at about a 40-50% chance, so they arrive as stretch items, not frontier,
      // and the planner rotates tracks: the learner follows every practice item it offers and counts the bridge ones.
      for (const x of today.items.filter((i) => (i.kind === "frontier" || i.kind === "stretch") && i.reason.code !== "proof-gate" && i.problemId)) {
        const proof = byId.get(x.problemId as string)?.kind === "proof";
        log.attempt(x.problemId as string, proof ? { minutes: 12, selfGrade: 8 } : { minutes: 12 });
        if (x.reason.track === track && solved.length < 3) solved.push(x.problemId as string);
      }
      day = new Date(day.getTime() + 86_400_000);
    }
    const s = replay(log.events, shipped);
    expect(s.issues).toEqual([]);
    // The placement set's two bridge solves count toward the node's three, so one new solve completes the rule.
    expect(solved.length).toBeGreaterThanOrEqual(1);
    expect(new Set(solved).size).toBe(solved.length);
    for (const id of solved) {
      expect(placementIds.has(id), id).toBe(false);
      expect(byId.get(id)?.tracks, id).toContain(track);
    }
    expect(s.nodes.find((n) => n.track === track && n.level === 5)?.solves).toBeGreaterThanOrEqual(3);
    // Level 6 then waits only for its Jonin hat, never for the left node: the next step is the exam.
    expect(s.nodes.find((n) => n.track === track && n.level === 6)).toMatchObject({ status: "locked", blockedBy: "hat" });
  });

  it("starts the bridge ratings at the middle of level 5 after placement, so level 5 practice is in band", () => {
    const log = new Log();
    log.add("packet.started", { packetId: "pl", kind: "placement", problemIds: shipped.roadmap.placement });
    for (const id of shipped.roadmap.placement) log.attempt(id, solving(id, { mode: "placement", minutes: 12 }));
    log.add("packet.finished", { packetId: "pl", minutes: 150 });
    const s = replay(log.events, shipped);
    for (const t of bridge) expect(s.ratings[t].rating).toBeGreaterThanOrEqual(priorRating(5));
    expect(priorRating(5)).toBe(1600);
  });
});

// Review finding: Putnam problems must stay out of quizzes and placement probes until the proof gate is open.
describe("Putnam problems before the proof gate", () => {
  it("never appear as a placement probe, however many problems the learner misses", () => {
    const log = new Log();
    log.add("packet.started", { packetId: "pl", kind: "placement", problemIds: shipped.roadmap.placement });
    for (const id of shipped.roadmap.placement) log.attempt(id, { mode: "placement", minutes: 30, outcome: "read-solution", stuckOn: "the first step" });
    const probes: string[] = [];
    for (let i = 0; i < 60; i++) {
      const next = nextPlacementProblem(replay(log.events, shipped));
      if (!next) break;
      probes.push(next.id);
      log.attempt(next.id, { mode: "placement", minutes: 30, outcome: "read-solution", stuckOn: "the first step" });
    }
    expect(probes.length).toBeGreaterThan(0);
    for (const id of probes) {
      expect(byId.get(id)?.source, id).not.toBe("putnam");
      expect(byId.get(id)?.ladderOnly, id).toBeFalsy();
    }
  });

  // With every non-Putnam problem of the technique attempted, only Putnam problems can fill the quiz; the open gate is the control.
  it("never appear in a quiz while the gate is closed, though they fill one once it is open", () => {
    const id = "am-gm";
    const quizIds = (open: boolean): string[] => {
      // Placement opens the levels am-gm is taught at; mastery from solves needs its lesson's node open.
      const log = new Log().placeAt(5);
      for (const p of shipped.problems) if (p.source !== "putnam" && p.techniques.includes(id)) log.attempt(p.id, solving(p.id, { minutes: 10, idea: 2 }, PROOF_GATE_GRADE - 1));
      if (open) log.placeAt(9).openProofGate(SHIPPED_GATE_PROOFS);
      const s = replay(log.events, shipped);
      expect(s.skills[id]?.status).toBe("mastered");
      expect(s.proofGate.open).toBe(open);
      return buildQuiz(s)?.problemIds ?? [];
    };
    expect(quizIds(true).filter((x) => byId.get(x)?.source === "putnam").length).toBeGreaterThan(0);
    expect(quizIds(false).filter((x) => byId.get(x)?.source === "putnam")).toEqual([]);
  });
});

describe("hinted Putnam problems", () => {
  // Review finding: the 40 hinted problems (A1, A2, B1, B2 of 2016-2025) are the early practice set, so each carries a technique tag.
  it("carry a technique in all but five of the 40 cases, so the planner can place them", () => {
    const hinted = shipped.problems.filter((p) => p.source === "putnam" && p.hints);
    expect(hinted).toHaveLength(40);
    expect(hinted.filter((p) => p.techniques.length === 0).length).toBeLessThanOrEqual(5);
  });
});

describe("references", () => {
  it("index 20 of Prof. Omar's sections with seven exercises each, and map the AoPS Volume 2 chapters to a track and levels", () => {
    const refs = shipped.references;
    expect(refs?.omar.sections.map((x) => x.section)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    for (const sec of refs?.omar.sections ?? []) expect(sec.exercises, `section ${sec.section}`).toBe(7);
    expect(refs?.aops2.chapters.length).toBeGreaterThan(10);
    for (const ch of refs?.aops2.chapters ?? []) expect(ch.levels.length, `chapter ${ch.chapter}`).toBe(2);
  });
});

// Source: PUT-23's plan, "12+ problems per core track per level at L1-L6; 20 at L1 rated 965 or less" (Loh's rating) and "exam papers: 3 AMC 8,
// 3 AMC 12, 3 AIME, 2 full Putnams from years not used in practice".
describe("practice coverage", () => {
  const practice = shipped.problems.filter((p) => !p.exam && p.source !== "putnam" && !p.ladderOnly);
  const core = ["algebra", "number-theory", "combinatorics", "geometry"] as const;

  it("offers twelve or more problems per core track and level 1-6", () => {
    for (const t of core) for (let level = 1; level <= 6; level++) {
      expect(practice.filter((p) => p.tracks[0] === t && p.level === level).length, `${t} L${level}`).toBeGreaterThanOrEqual(12);
    }
  });

  // Source: PUT-23's plan: 20 at L1 rated 965 or less (Loh's rating) per core track.
  it("offers twenty or more level 1 contest problems per core track that Loh rates 965 or lower", () => {
    for (const t of core) {
      expect(practice.filter((p) => p.tracks[0] === t && p.level === 1 && p.loh && p.loh.rating <= 965).length, t).toBeGreaterThanOrEqual(20);
    }
  });

  // Source: the captain's choice "Offer an easy AMC 8 problem when the usual range is empty" on the review of PUT-26: every shipped level 1
  // prior is 1000 or higher, so a beginner at 1000 has nothing in the 55-75% band and is offered the easiest AMC 8 problem instead.
  it("gives a beginner at 1000 the easiest AMC 8 problem as the first task, outside the usual range", () => {
    const state = replay(new Log().settings({ experience: "none" }).events, shipped);
    const first = plan(state, "2026-12-21").items[0];
    expect(first?.kind).toBe("frontier");
    expect(first?.reason.code).toBe("easy-start");
    const easiest = Math.min(...bySource("amc8").filter((p) => !p.exam && !p.ladderOnly).map((p) => p.rating));
    expect(byId.get(first!.problemId!)?.source).toBe("amc8");
    expect(byId.get(first!.problemId!)?.rating).toBe(easiest);
    expect(byId.get(first!.problemId!)?.where).toMatch(/^https:\/\/live\.poshenloh\.com\/past-contests\/amc8\//);
  });

  it("holds the exam papers out of practice: three AMC 8, three AMC 12, three AIME and the 2012 and 2014 Putnams", () => {
    const count = (c: string) => shipped.exams.filter((e) => e.contest === c).length;
    expect([count("amc8"), count("amc12"), count("aime"), count("putnam")]).toEqual([3, 3, 3, 2]);
    expect(shipped.exams.filter((e) => e.contest === "putnam").map((e) => e.id).sort()).toEqual(["putnam-2012", "putnam-2014"]);
    const onPaper = new Set(shipped.exams.flatMap((e) => e.problemIds));
    expect(onPaper.size).toBe(25 * 3 + 25 * 3 + 15 * 3 + 12 * 2);
    for (const id of onPaper) expect(byId.get(id)?.exam, id).toBe(true);
    expect(shipped.problems.filter((p) => p.exam).map((p) => p.id).sort()).toEqual([...onPaper].sort());
  });

  // Source: PUT-23's plan, "exam papers ... from years not used in practice": a sitting is reserved as a whole, so a practice question from the same
  // sitting is out even under another ID. AMC 10 and AMC 12 of one year and letter share questions, AIME I and II and the AMC letters are separate sittings.
  const sittingOf = (id: string): string | undefined => {
    const m = /^amc8-(\d{4})-\d+$/.exec(id) ?? /^amc(?:10|12)([ab])-(\d{4})-\d+$/.exec(id) ?? /^aime-(\d{4})-(i|ii)-\d+$/.exec(id) ?? /^putnam-(\d{4})-[ab]\d$/.exec(id);
    if (!m) return undefined;
    if (id.startsWith("amc8")) return `amc8:${m[1]}`;
    if (id.startsWith("amc")) return `amc:${m[2]}${m[1]}`;
    if (id.startsWith("aime")) return `aime:${m[1]}${m[2]}`;
    return `putnam:${m[1]}`;
  };
  const reservedSittings = (): Set<string> => new Set(shipped.exams.map((e) => /^amc8-(\d{4})$/.exec(e.id) ? `amc8:${e.id.slice(5)}` : /^amc12-(\d{4})([ab])$/.exec(e.id) ? `amc:${e.id.slice(6, 10)}${e.id.slice(10)}` : /^aime-(\d{4})(i{1,2})$/.exec(e.id) ? `aime:${e.id.slice(5, 9)}${e.id.slice(9)}` : `putnam:${e.id.slice(7)}`));

  it("keeps every question of a reserved sitting out of practice, whatever its ID", () => {
    const reserved = reservedSittings();
    expect([...reserved].sort()).toEqual(["aime:2024i", "aime:2025i", "aime:2025ii", "amc8:2023", "amc8:2024", "amc8:2025", "amc:2024a", "amc:2024b", "amc:2025b", "putnam:2012", "putnam:2014"]);
    for (const p of shipped.problems) if (!p.exam) expect(reserved.has(sittingOf(p.id) ?? ""), `${p.id} is from a reserved sitting`).toBe(false);
    for (const p of shipped.problems) if (p.exam) expect(reserved.has(sittingOf(p.id) ?? ""), `${p.id} is flagged but its sitting is not reserved`).toBe(true);
    // The AMC 10 and AMC 12 questions once shared across the line, and sittings next to a reserved one that stay open.
    for (const id of ["amc10a-2024-15", "amc10b-2024-1", "amc10b-2025-1", "aime-2024-i-3", "amc8-2025-1", "putnam-2012-a1"]) expect(reserved.has(sittingOf(id) ?? ""), id).toBe(true);
    for (const id of ["amc10a-2025-1", "aime-2024-ii-3", "amc8-2022-1", "putnam-2013-a1", "amc12a-2025-1"]) expect(reserved.has(sittingOf(id) ?? ""), id).toBe(false);
  });

  // Source: PUT-23's plan, "from years not used in practice": a contest family reserves a year as a whole, so the opposite sitting of that year
  // (AIME II beside a reserved AIME I, AMC 12A beside a reserved 12B) is out too, while another contest in the same calendar year is not.
  const familyYear = (id: string): string | undefined => {
    const m = /^(amc8|amc10[ab]|amc12[ab]|aime|putnam)-(\d{4})-/.exec(id);
    return m ? `${m[1]?.replace(/^(amc)(?:10|12)[ab]$/, "$1")}:${m[2]}` : undefined;
  };
  const reservedFamilyYears = (): Set<string> => new Set(shipped.problems.filter((p) => p.exam).map((p) => familyYear(p.id)).filter((x): x is string => !!x));

  it("keeps a reserved year of a contest family out of practice, in either sitting, and leaves other contests of that year open", () => {
    const reserved = reservedFamilyYears();
    expect([...reserved].sort()).toEqual(["aime:2024", "aime:2025", "amc8:2023", "amc8:2024", "amc8:2025", "amc:2024", "amc:2025", "putnam:2012", "putnam:2014"]);
    // A retired stub only keeps an old log replaying; it is offered nowhere.
    for (const p of shipped.problems) if (!p.exam && p.source !== "retired") expect(reserved.has(familyYear(p.id) ?? ""), `${p.id} is practice in a reserved ${familyYear(p.id)}`).toBe(false);
    for (const id of ["aime-2024-ii-3", "amc12a-2025-1", "amc10a-2025-1", "amc12b-2024-5", "amc8-2024-2"]) expect(reserved.has(familyYear(id) ?? ""), id).toBe(true);
    for (const id of ["aime-2023-i-1", "amc10a-2023-1", "amc8-2022-1", "putnam-2013-a1", "chen-otis-22"]) expect(reserved.has(familyYear(id) ?? ""), id).toBe(false);
  });
});
