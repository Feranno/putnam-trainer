// Builds the private Putnam statement cache from Kedlaya's yearly TeX files. Run `npm run statements:import`.
// Statements are MAA copyright, shown on the archive with permission: the cache stays on this machine, in a
// git-ignored folder. Solutions are never fetched; the cache holds only a link to them.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CACHE_FILE, CACHE_SUBDIR, FIRST_YEAR, LAST_YEAR, missingYears } from "../src/statements/cache.ts";
import { assertPrivateDir, importYears, readCache } from "../src/statements/importer.ts";
import { mathProblems } from "../src/statements/markdown.ts";
import { YearSource } from "../src/statements/source.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function usage(): never {
  console.error("usage: node scripts/import-statements.ts [--years 2019,2026 | 1990-2000] [--refresh] [--check] [--dir <cache folder>]");
  process.exit(2);
}

function parseYears(spec: string): number[] {
  const out: number[] = [];
  for (const part of spec.split(",")) {
    const m = /^(\d{4})(?:-(\d{4}))?$/.exec(part.trim());
    if (!m) usage();
    for (let y = Number(m[1]); y <= Number(m[2] ?? m[1]); y++) out.push(y);
  }
  return out;
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const value = (n: string): string | undefined => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
  const dir = assertPrivateDir(value("--dir") ?? join(root, CACHE_SUBDIR), root);

  if (args.includes("--check")) {
    const cache = readCache(dir);
    const problems = missingYears(cache);
    for (const [id, s] of Object.entries(cache.statements)) for (const p of mathProblems(s.markdown)) problems.push(`${id}: ${p}`);
    console.log(`${Object.keys(cache.statements).length} statements for ${Object.keys(cache.years).length} years in ${join(dir, CACHE_FILE)}`);
    for (const p of problems) console.log(`  ${p}`);
    return problems.length === 0 ? 0 : 1;
  }

  const years = parseYears(value("--years") ?? `${FIRST_YEAR}-${LAST_YEAR}`);
  const source = new YearSource({ log: (l) => console.log(`  ${l}`) });
  const { cache, failures } = await importYears({ dir, years, fetchYear: (y) => source.fetchYear(y), refresh: args.includes("--refresh"), log: console.log });
  console.log(`${Object.keys(cache.statements).length} statements in ${join(dir, CACHE_FILE)}`);
  if (failures.length > 0) {
    console.error(`\n${failures.length} year(s) not imported:\n${failures.map((f) => `  ${f}`).join("\n")}`);
    return 1;
  }
  return 0;
}

process.exitCode = await main().catch((e: Error) => {
  console.error(e.message);
  return 1;
});
