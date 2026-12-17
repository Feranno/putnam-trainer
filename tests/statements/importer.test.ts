import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { bundledContent } from "../../src/bundledContent.ts";
import { CACHE_FILE, CACHE_SUBDIR, emptyCache, missingYears, parseCache, withStatements } from "../../src/statements/cache.ts";
import { importYears } from "../../src/statements/importer.ts";
import type { Fetched } from "../../src/statements/source.ts";
import { texFile } from "./texFixtures.ts";

// Task words: "reads the yearly TeX files ... into a git-ignored cache folder on this Mac ... keyed by problem id";
// "Never commit, publish or sync the text; never copy solutions, only link them".
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const scratch = (): string => {
  const d = mkdtempSync(join(tmpdir(), "putnam-import-"));
  dirs.push(d);
  return d;
};
const web = (year: number, tex: string): Fetched => ({ tex, via: "web-archive", url: `https://web.archive.org/web/20261209174331id_/https://kskedlaya.org/putnam-archive/${year}.tex` });
const NOW = () => new Date("2026-12-16T09:00:00Z");

describe("importing years into the cache", () => {
  it("writes statements keyed by id with a link to each year's PDF and, from 1995, its solutions", async () => {
    const dir = scratch();
    const { cache, failures } = await importYears({ dir, years: [1994, 1995, 2026], fetchYear: async (y) => web(y, texFile({ year: y, dashed: y < 1994 })), now: NOW });
    expect(failures).toEqual([]);
    expect(Object.keys(cache.statements)).toHaveLength(36);
    expect(cache.statements["putnam-2026-d3"]).toMatchObject({ year: 2026, label: "D3", pdfUrl: "https://kskedlaya.org/putnam-archive/2026.pdf", solutionUrl: "https://kskedlaya.org/putnam-archive/2026s.pdf" });
    expect(cache.statements["putnam-1995-a1"]?.solutionUrl).toBe("https://kskedlaya.org/putnam-archive/1995s.pdf");
    expect(cache.statements["putnam-1994-b6"]).not.toHaveProperty("solutionUrl");
    expect(cache.years["2026"]).toEqual({ via: "web-archive", url: web(2026, "").url, retrievedAt: "2026-12-16T09:00:00.000Z", sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(parseCache(readFileSync(join(dir, CACHE_FILE), "utf8"))).toEqual(cache);
    expect(readFileSync(join(dir, "raw", "2026.tex"), "utf8")).toBe(texFile({ year: 2026 }));
  });

  it("stores no solution text: a statement holds only what its own TeX file held", async () => {
    const dir = scratch();
    const { cache } = await importYears({ dir, years: [2019], fetchYear: async (y) => web(y, texFile({ year: y, bodies: { A1: "Count the subsets of $\\{1,2,3\\}$." } })), now: NOW });
    expect(cache.statements["putnam-2019-a1"]?.markdown).toBe("Count the subsets of $\\{1,2,3\\}$.");
  });

  it("reads a year from its saved TeX the second time, without fetching", async () => {
    const dir = scratch();
    let fetched = 0;
    const fetchYear = async (y: number): Promise<Fetched> => (fetched++, web(y, texFile({ year: y })));
    await importYears({ dir, years: [2019], fetchYear });
    await importYears({ dir, years: [2019], fetchYear });
    expect(fetched).toBe(1);
    await importYears({ dir, years: [2019], fetchYear, refresh: true });
    expect(fetched).toBe(2);
  });

  it("reports a year it cannot convert, saves the others, and leaves the failed year's earlier copy alone", async () => {
    const dir = scratch();
    await importYears({ dir, years: [2018], fetchYear: async (y) => web(y, texFile({ year: y })) });
    const before = readFileSync(join(dir, CACHE_FILE), "utf8");
    const { cache, failures } = await importYears({
      dir,
      years: [2018, 2019],
      refresh: true,
      fetchYear: async (y) => web(y, y === 2018 ? texFile({ year: y, bodies: { A2: "Let \\mystery be odd." } }) : texFile({ year: y })),
    });
    expect(failures).toEqual(["2018: Putnam 2018 A2: unsupported command \\mystery"]);
    expect(Object.keys(cache.years)).toEqual(["2018", "2019"]);
    expect(JSON.stringify(cache.statements).includes("mystery")).toBe(false);
    expect(readFileSync(join(dir, CACHE_FILE), "utf8")).not.toBe(before);
    expect(cache.statements["putnam-2018-a1"]).toBeDefined();
  });

  it("does not store a year whose math KaTeX rejects, and says which statement", async () => {
    const dir = scratch();
    const { cache, failures } = await importYears({ dir, years: [2019], fetchYear: async (y) => web(y, texFile({ year: y, bodies: { B4: "Show that $\\notacommand{x}$ holds." } })) });
    expect(Object.keys(cache.statements)).toEqual([]);
    expect(failures[0]).toContain("putnam-2019-b4: KaTeX parse error: Undefined control sequence: \\notacommand");
    expect(existsSync(join(dir, "raw", "2019.tex"))).toBe(false);
  });
});

describe("the cache as the trainer uses it", () => {
  it("lists years that are missing or short", async () => {
    const dir = scratch();
    const { cache } = await importYears({ dir, years: [1985, 1986], fetchYear: async (y) => web(y, texFile({ year: y, dashed: true })) });
    delete cache.statements["putnam-1986-b6"];
    expect(missingYears(cache, 1985, 1987)).toEqual(["1986: 11 statements, expected 12", "1987: not imported"]);
  });

  it("attaches a statement only to the Putnam problem with that id", async () => {
    const dir = scratch();
    const { cache } = await importYears({ dir, years: [2019], fetchYear: async (y) => web(y, texFile({ year: y, bodies: { A1: "Find all $n$." } })) });
    const content = bundledContent();
    const attached = withStatements(content, cache);
    expect(attached.problems.find((p) => p.id === "putnam-2019-a1")?.statement).toBe("Find all $n$.");
    expect(attached.problems.filter((p) => p.statement && p.id !== "putnam-2019-a1")).toEqual(content.problems.filter((p) => p.statement && p.id !== "putnam-2019-a1"));
    expect(withStatements(content, undefined)).toBe(content);
    expect(withStatements(content, emptyCache()).problems.every((p, i) => p === content.problems[i])).toBe(true);
  });

  it("rejects a cache file that is not the saved shape", () => {
    expect(() => parseCache("{")).toThrow(/not valid JSON/);
    expect(() => parseCache('{"version":1,"years":{},"statements":{"putnam-2019-a1":{"year":2019}}}')).toThrow(/statements\.putnam-2019-a1/);
  });
});

describe("keeping the text private", () => {
  const git = (...args: string[]): string => execFileSync("git", args, { cwd: process.cwd(), encoding: "utf8" });

  it("puts the cache and its raw TeX in a folder git ignores", () => {
    for (const f of [`${CACHE_SUBDIR}/${CACHE_FILE}`, `${CACHE_SUBDIR}/raw/2019.tex`]) {
      expect(git("check-ignore", "-v", f)).toContain("content/private");
    }
  });

  it("tracks nothing under content/private", () => {
    expect(git("ls-files", "content/private").trim()).toBe("");
  });
});
