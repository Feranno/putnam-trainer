import { describe, expect, it } from "vitest";
import type { TodayPlan } from "../../src/plan.ts";
import { emptyCache, type StatementCache } from "../../src/statements/cache.ts";
import { loadStatementCache, planProblemIds, statementViewFor, statementViews } from "../../src/statements/panel.ts";

// Task words: "lets the trainer show it beside the timer".
const reason = { code: "test", detail: "", expected: null, track: null } as unknown as TodayPlan["items"][number]["reason"];
const plan: TodayPlan = {
  date: "2026-12-16",
  week: 2,
  dayMinutes: 60,
  notices: [],
  items: [
    { kind: "recall", minutes: 10, reason, cardIds: ["c1"] },
    { kind: "frontier", minutes: 30, reason, problemId: "putnam-2019-a1" },
    { kind: "session", minutes: 90, reason, problemIds: ["putnam-2019-a1", "putnam-2018-b2"], packets: [["putnam-2018-b2", "putnam-2018-b3", "putnam-2018-b4"], ["aime-2015-i-10", "putnam-2018-b5", "putnam-2018-b6"]] },
    { kind: "parked", minutes: 20, reason, problemId: null },
  ],
};
const cache: StatementCache = {
  ...emptyCache(),
  statements: {
    "putnam-2019-a1": { year: 2019, label: "A1", markdown: "Let $x$ be *odd*.", figure: false, pdfUrl: "https://kskedlaya.org/putnam-archive/2019.pdf", pdfArchiveUrl: "https://web.archive.org/web/2/https://kskedlaya.org/putnam-archive/2019.pdf" },
    "putnam-2018-b2": { year: 2018, label: "B2", markdown: "See the figure.", figure: true, pdfUrl: "https://kskedlaya.org/putnam-archive/2018.pdf", pdfArchiveUrl: "https://web.archive.org/web/2/https://kskedlaya.org/putnam-archive/2018.pdf" },
  },
};

describe("statements beside the plan", () => {
  it("lists the plan's problems once each, in plan order, from items, sessions and packets", () => {
    expect(planProblemIds(plan)).toEqual(["putnam-2019-a1", "putnam-2018-b2", "putnam-2018-b3", "putnam-2018-b4", "aime-2015-i-10", "putnam-2018-b5", "putnam-2018-b6"]);
  });

  it("gives a rendered view for each planned problem the cache holds, with its links", () => {
    const views = statementViews(plan, cache);
    expect(views.map((v) => [v.id, v.label, v.figure, v.pdfArchiveUrl])).toEqual([
      ["putnam-2019-a1", "Putnam 2019 A1", false, "https://web.archive.org/web/2/https://kskedlaya.org/putnam-archive/2019.pdf"],
      ["putnam-2018-b2", "Putnam 2018 B2", true, "https://web.archive.org/web/2/https://kskedlaya.org/putnam-archive/2018.pdf"],
    ]);
    expect(views[0]!.html).toContain("<em>odd</em>");
    expect(views[0]!.html).toContain('class="katex"');
    // The solution link stays out of the view: the attempt timer's own gate decides when it is shown.
    expect(JSON.stringify(views)).not.toMatch(/2019s\.pdf|solution/);
  });

  it("adds problems the learner asked for by id, after the plan's, once each", () => {
    expect(statementViews(plan, cache, ["putnam-2018-b2", "putnam-2019-b9", "putnam-2018-zz"]).map((v) => v.id)).toEqual(["putnam-2019-a1", "putnam-2018-b2"]);
    expect(statementViews({ ...plan, items: [] }, cache, ["putnam-2018-b2"]).map((v) => v.id)).toEqual(["putnam-2018-b2"]);
  });

  it("gives the view for one problem id, as the attempt timer needs it, or nothing", () => {
    expect(statementViewFor(cache, "putnam-2019-a1")?.label).toBe("Putnam 2019 A1");
    expect(statementViewFor(cache, "putnam-2019-b1")).toBeUndefined();
    expect(statementViewFor(undefined, "putnam-2019-a1")).toBeUndefined();
  });

  it("shows nothing when there is no cache", () => {
    expect(statementViews(plan, undefined)).toEqual([]);
  });
});

describe("reading the cache through the server", () => {
  const serving = (status: number, body: string): void => {
    globalThis.fetch = (async () => new Response(body, { status })) as typeof fetch;
  };

  it("returns undefined when the server has no cache and the cache when it has one", async () => {
    serving(404, '{"error":"no private statement cache"}');
    expect(await loadStatementCache()).toBeUndefined();
    serving(200, JSON.stringify(cache));
    expect((await loadStatementCache())?.statements["putnam-2019-a1"]?.label).toBe("A1");
  });

  it("fails on any other answer and on a cache that is not the saved shape", async () => {
    serving(500, "boom");
    await expect(loadStatementCache()).rejects.toThrow("answered 500");
    serving(200, '{"version":2}');
    await expect(loadStatementCache()).rejects.toThrow(/invalid/);
  });
});
