import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CACHE_FILE, emptyCache, parseCache, type StatementCache } from "./cache.ts";
import { mathProblems } from "./markdown.ts";
import { pdfUrl, solutionUrl, type Fetched } from "./source.ts";
import { parseYearTex } from "./tex.ts";

export interface ImportOptions {
  /** The cache folder: `statements.json` beside a `raw/` folder of the yearly TeX files. */
  dir: string;
  years: number[];
  /** Reads a year's TeX from the archive or the Web Archive. */
  fetchYear: (year: number) => Promise<Fetched>;
  /** Fetch again even when a year's TeX is already in the cache. */
  refresh?: boolean;
  log?: (line: string) => void;
  now?: () => Date;
}

export interface ImportResult {
  cache: StatementCache;
  /** One line per year that could not be imported; the other years are still saved. */
  failures: string[];
}

export function writeAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

export function readCache(dir: string): StatementCache {
  const path = join(dir, CACHE_FILE);
  return existsSync(path) ? parseCache(readFileSync(path, "utf8")) : emptyCache();
}

/**
 * Converts each year's statements and saves the cache. A year is replaced only when its TeX parsed and every
 * math span rendered in KaTeX, so a failing year leaves the earlier copy of that year untouched.
 */
export async function importYears({ dir, years, fetchYear, refresh = false, log = () => {}, now = () => new Date() }: ImportOptions): Promise<ImportResult> {
  const cache = readCache(dir);
  const failures: string[] = [];
  for (const year of years) {
    const rawPath = join(dir, "raw", `${year}.tex`);
    try {
      let tex: string;
      let meta = cache.years[String(year)];
      if (existsSync(rawPath) && !refresh && meta) {
        tex = readFileSync(rawPath, "utf8");
      } else {
        const got = await fetchYear(year);
        tex = got.tex;
        meta = { via: got.via, url: got.url, retrievedAt: now().toISOString(), sha256: createHash("sha256").update(tex).digest("hex") };
      }
      const parsed = parseYearTex(tex, year);
      const bad = parsed.flatMap((s) => mathProblems(s.markdown).map((p) => `${s.id}: ${p}`));
      if (bad.length > 0) throw new Error(`math KaTeX rejects:\n    ${bad.join("\n    ")}`);
      for (const k of Object.keys(cache.statements)) if (cache.statements[k]!.year === year) delete cache.statements[k];
      const solutions = solutionUrl(year);
      for (const s of parsed) {
        cache.statements[s.id] = { year, label: s.label, markdown: s.markdown, figure: s.figure, pdfUrl: pdfUrl(year), ...(solutions ? { solutionUrl: solutions } : {}) };
      }
      cache.years[String(year)] = meta;
      writeAtomic(rawPath, tex);
      log(`${year}: ${parsed.length} statements (${meta.via})`);
    } catch (e) {
      failures.push(`${year}: ${(e as Error).message}`);
      log(`${year}: FAILED ${(e as Error).message}`);
    }
  }
  const sorted: StatementCache = { ...cache, statements: Object.fromEntries(Object.entries(cache.statements).sort(([a], [b]) => a.localeCompare(b))) };
  writeAtomic(join(dir, CACHE_FILE), `${JSON.stringify(sorted, null, 1)}\n`);
  return { cache: sorted, failures };
}
