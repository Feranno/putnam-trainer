import { createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { CACHE_FILE, emptyCache, parseCache, type StatementCache } from "./cache.ts";
import { mathProblems } from "./markdown.ts";
import { pdfArchiveUrl, pdfUrl, RateLimited, solutionUrl, type Fetched } from "./source.ts";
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

const isInside = (child: string, parent: string): boolean => {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

/** The real path of `p`, resolving links in the part that exists and keeping the rest as written. */
function realResolve(p: string): string {
  const target = resolve(p);
  let existing = target;
  while (!existsSync(existing)) existing = dirname(existing);
  return join(realpathSync(existing), relative(existing, target));
}

/**
 * Writes `text` to `path` through a temporary file that is created new (never through an existing link) and renamed
 * into place. With `within`, the file's real folder must be inside that folder's real path and the target must not
 * itself be a link, so a link planted in the cache folder cannot send the text elsewhere.
 */
export function writeAtomic(path: string, text: string, within?: string): void {
  mkdirSync(dirname(path), { recursive: true });
  if (within !== undefined && !isInside(realResolve(dirname(path)), realResolve(within))) throw new Error(`refusing to write ${path}: it resolves outside ${within}`);
  if (existsSync(path) && lstatSync(path).isSymbolicLink()) throw new Error(`refusing to write ${path}: it is a link`);
  const tmp = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    writeFileSync(tmp, text, { flag: "wx" });
    renameSync(tmp, path);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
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
  const sha = (tex: string): string => createHash("sha256").update(tex).digest("hex");
  for (const [n, year] of years.entries()) {
    const rawPath = join(dir, "raw", `${year}.tex`);
    try {
      let tex: string | undefined;
      let meta = cache.years[String(year)];
      // Saved TeX is reused only while it still matches the hash recorded with its provenance.
      if (existsSync(rawPath) && !refresh && meta) {
        const saved = readFileSync(rawPath, "utf8");
        if (sha(saved) === meta.sha256) tex = saved;
        else log(`${year}: the saved TeX does not match its recorded hash; reading it again`);
      }
      if (tex === undefined) {
        const got = await fetchYear(year);
        tex = got.tex;
        meta = { via: got.via, url: got.url, retrievedAt: now().toISOString(), sha256: sha(tex) };
      }
      const parsed = parseYearTex(tex, year);
      const bad = parsed.flatMap((s) => mathProblems(s.markdown).map((p) => `${s.id}: ${p}`));
      if (bad.length > 0) throw new Error(`math KaTeX rejects:\n    ${bad.join("\n    ")}`);
      // The TeX is saved first: if that fails the year's statements and provenance are left as they were.
      writeAtomic(rawPath, tex, dir);
      for (const k of Object.keys(cache.statements)) if (cache.statements[k]!.year === year) delete cache.statements[k];
      const solutions = solutionUrl(year);
      for (const s of parsed) {
        cache.statements[s.id] = { year, label: s.label, markdown: s.markdown, figure: s.figure, pdfUrl: pdfUrl(year), pdfArchiveUrl: pdfArchiveUrl(year), ...(solutions ? { solutionUrl: solutions } : {}) };
      }
      cache.years[String(year)] = meta!;
      log(`${year}: ${parsed.length} statements (${meta!.via})`);
    } catch (e) {
      failures.push(`${year}: ${(e as Error).message}`);
      log(`${year}: FAILED ${(e as Error).message}`);
      if (e instanceof RateLimited) {
        // The Web Archive is refusing this client; trying the next year would only spend more requests.
        for (const rest of years.slice(n + 1)) failures.push(`${rest}: not attempted, the Web Archive is rate limiting this client`);
        break;
      }
    }
  }
  const sorted: StatementCache = { ...cache, statements: Object.fromEntries(Object.entries(cache.statements).sort(([a], [b]) => a.localeCompare(b))) };
  writeAtomic(join(dir, CACHE_FILE), `${JSON.stringify(sorted, null, 1)}\n`, dir);
  return { cache: sorted, failures };
}

/**
 * The private folder is the only place the importer may write: git ignores it and the build and dev server never
 * serve it. Links are resolved, so a folder that only looks like it is inside content/private is refused.
 */
export function assertPrivateDir(dir: string, root: string): string {
  const base = resolve(root, "content/private");
  const target = resolve(dir);
  const rel = relative(base, target);
  if (rel.startsWith("..") || isAbsolute(rel) || rel === "") throw new Error(`refusing to write the statement cache to ${target}: it must be inside ${base}`);
  const realBase = join(realResolve(root), "content/private");
  if (!isInside(realResolve(target), realBase) || realResolve(target) === realBase) {
    throw new Error(`refusing to write the statement cache to ${target}: it resolves outside ${realBase}`);
  }
  return target;
}
