import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { bundledContent } from "../../src/bundledContent.ts";
import { CACHE_FILE, CACHE_SUBDIR, emptyCache, missingYears, parseCache, withStatements } from "../../src/statements/cache.ts";
import { assertPrivateDir, importYears, writeAtomic } from "../../src/statements/importer.ts";
import { RateLimited, type Fetched } from "../../src/statements/source.ts";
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

describe("a failed or interrupted import leaves earlier work intact", () => {
  it("keeps a year's statements, provenance and saved TeX when its refresh fails to convert", async () => {
    const dir = scratch();
    await importYears({ dir, years: [2018], fetchYear: async (y) => web(y, texFile({ year: y })), now: NOW });
    const rawBefore = readFileSync(join(dir, "raw", "2018.tex"), "utf8");
    const { cache } = await importYears({ dir, years: [2018], refresh: true, fetchYear: async (y) => web(y, texFile({ year: y, bodies: { A1: "Let \\mystery be odd." } })) });
    expect(readFileSync(join(dir, "raw", "2018.tex"), "utf8")).toBe(rawBefore);
    expect(cache.years["2018"]?.retrievedAt).toBe("2026-12-16T09:00:00.000Z");
    expect(cache.statements["putnam-2018-a1"]?.markdown).not.toContain("mystery");
  });

  it("changes neither the statements nor the provenance when the TeX cannot be saved", async () => {
    const dir = scratch();
    await importYears({ dir, years: [2018], fetchYear: async (y) => web(y, texFile({ year: y })), now: NOW });
    const before = readFileSync(join(dir, CACHE_FILE), "utf8");
    rmSync(join(dir, "raw"), { recursive: true });
    writeFileSync(join(dir, "raw"), "a file where the folder should be");
    const { cache, failures } = await importYears({ dir, years: [2018], refresh: true, fetchYear: async (y) => web(y, texFile({ year: y, bodies: { A1: "A new first problem." } })) });
    expect(failures).toHaveLength(1);
    expect(cache.statements["putnam-2018-a1"]?.markdown).not.toBe("A new first problem.");
    expect(readFileSync(join(dir, CACHE_FILE), "utf8")).toBe(before);
  });

  it("reads a year again when its saved TeX no longer matches the recorded hash", async () => {
    const dir = scratch();
    let fetched = 0;
    const fetchYear = async (y: number): Promise<Fetched> => (fetched++, web(y, texFile({ year: y })));
    await importYears({ dir, years: [2019], fetchYear });
    writeFileSync(join(dir, "raw", "2019.tex"), `${texFile({ year: 2019 })}% edited by hand\n`);
    await importYears({ dir, years: [2019], fetchYear });
    expect(fetched).toBe(2);
    expect(readFileSync(join(dir, "raw", "2019.tex"), "utf8")).toBe(texFile({ year: 2019 }));
  });

  it("stops at the first rate limit, keeps the years already saved and names the years it skipped", async () => {
    const dir = scratch();
    const calls: number[] = [];
    const { cache, failures } = await importYears({
      dir,
      years: [2017, 2018, 2019, 2020],
      fetchYear: async (y) => {
        calls.push(y);
        if (y === 2018) throw new RateLimited("HTTP 429", 3_600_000);
        return web(y, texFile({ year: y }));
      },
    });
    expect(calls).toEqual([2017, 2018]);
    expect(Object.keys(cache.years)).toEqual(["2017"]);
    expect(failures).toEqual(["2018: HTTP 429", "2019: not attempted, the Web Archive is rate limiting this client", "2020: not attempted, the Web Archive is rate limiting this client"]);
  });
});

describe("where the importer may write", () => {
  it("accepts a folder inside content/private and refuses the project root, a sibling and a parent escape", () => {
    const root = "/work/trainer";
    expect(assertPrivateDir("/work/trainer/content/private/statements", root)).toBe("/work/trainer/content/private/statements");
    for (const bad of ["/work/trainer", "/work/trainer/content", "/work/trainer/content/private", "/work/trainer/content/public/statements", "/work/trainer/content/private/../statements", "/tmp/statements"]) {
      expect(() => assertPrivateDir(bad, root), bad).toThrow(/must be inside \/work\/trainer\/content\/private/);
    }
  });
});

describe("links cannot lead the writes out of the private folder", () => {
  it("refuses a cache folder whose real path is outside content/private, and a content/private that is itself a link", () => {
    const root = scratch();
    const outside = scratch();
    mkdirSync(join(root, "content/private"), { recursive: true });
    symlinkSync(outside, join(root, "content/private/statements"));
    expect(() => assertPrivateDir(join(root, "content/private/statements"), root)).toThrow(/resolves outside/);
    expect(() => assertPrivateDir(join(root, "content/private/statements/deeper"), root)).toThrow(/resolves outside/);
    const root2 = scratch();
    mkdirSync(join(root2, "content"), { recursive: true });
    symlinkSync(outside, join(root2, "content/private"));
    expect(() => assertPrivateDir(join(root2, "content/private/statements"), root2)).toThrow(/resolves outside/);
    const fine = scratch();
    mkdirSync(join(fine, "content/private"), { recursive: true });
    expect(assertPrivateDir(join(fine, "content/private/statements"), fine)).toBe(join(fine, "content/private/statements"));
  });

  it("refuses to save a year's TeX through a raw folder that is a link, leaving the other folder empty", async () => {
    const dir = scratch();
    const outside = scratch();
    symlinkSync(outside, join(dir, "raw"));
    const { failures } = await importYears({ dir, years: [2019], fetchYear: async (y) => web(y, texFile({ year: y })) });
    expect(failures[0]).toContain("resolves outside");
    expect(readdirSync(outside)).toEqual([]);
  });

  it("does not write through a target that is a link", () => {
    const dir = scratch();
    const outside = scratch();
    writeFileSync(join(outside, "victim"), "keep");
    symlinkSync(join(outside, "victim"), join(dir, "statements.json"));
    expect(() => writeAtomic(join(dir, "statements.json"), "new", dir)).toThrow(/is a link/);
    expect(readFileSync(join(outside, "victim"), "utf8")).toBe("keep");
    rmSync(join(dir, "statements.json"));
    writeAtomic(join(dir, "statements.json"), "new", dir);
    expect(readFileSync(join(outside, "victim"), "utf8")).toBe("keep");
    expect(readFileSync(join(dir, "statements.json"), "utf8")).toBe("new");
  });
});

describe("the cache as the trainer uses it", () => {
  it("lists years that are missing or short", async () => {
    const dir = scratch();
    const { cache } = await importYears({ dir, years: [1985, 1986], fetchYear: async (y) => web(y, texFile({ year: y, dashed: true })) });
    delete cache.statements["putnam-1986-b6"];
    expect(missingYears(cache, 1985, 1987)).toEqual(["1986: missing putnam-1986-b6", "1987: not imported"]);
  });

  it("attaches a statement only to the Putnam problem with that id", async () => {
    const dir = scratch();
    const { cache } = await importYears({ dir, years: [2019], fetchYear: async (y) => web(y, texFile({ year: y, bodies: { A1: "Find all $n$." } })) });
    // The shipped catalog lists all twelve 2019 problems, so keep only A1 in the cache to see that no other id picks it up.
    for (const id of Object.keys(cache.statements)) if (id !== "putnam-2019-a1") delete cache.statements[id];
    const content = bundledContent();
    const attached = withStatements(content, cache);
    // The committed content is link-only and its Problem type has no statement, so the cache's private text is read through a cast.
    const statementOf = (p: object): string | undefined => (p as { statement?: string }).statement;
    expect(statementOf(attached.problems.find((p) => p.id === "putnam-2019-a1") ?? {})).toBe("Find all $n$.");
    expect(attached.problems.filter((p) => statementOf(p) && p.id !== "putnam-2019-a1")).toEqual([]);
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
