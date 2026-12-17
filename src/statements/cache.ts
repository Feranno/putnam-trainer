import { z } from "zod";
import type { Content } from "../content.ts";

/**
 * The private statement cache, `content/private/statements/statements.json`, keyed by problem id.
 * The folder is git-ignored and never bundled; nothing here may be written anywhere else.
 */
export const CACHE_SUBDIR = "content/private/statements";
export const CACHE_FILE = "statements.json";

export const FIRST_YEAR = 1985;
/** The newest competition the import expects; raise it when a new year's files are posted. */
export const LAST_YEAR = 2026;

const id = z.string().regex(/^putnam-\d{4}-[a-d][1-6]$/);

export const statementSchema = z.object({
  year: z.number().int(),
  label: z.string().regex(/^[A-D][1-6]$/),
  markdown: z.string().min(1),
  /** The TeX held a picture this copy cannot show. */
  figure: z.boolean(),
  /** The year's problem PDF, where figures and the original layout are. */
  pdfUrl: z.url(),
  /** The archive's solutions (for 1995 and later): a link only, the text is never copied. */
  solutionUrl: z.url().optional(),
});
export type CachedStatement = z.output<typeof statementSchema>;

export const cacheSchema = z.object({
  version: z.literal(1),
  years: z.record(
    z.string().regex(/^\d{4}$/),
    z.object({ via: z.enum(["archive", "web-archive"]), url: z.string(), retrievedAt: z.iso.datetime({ offset: true }), sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
  ),
  statements: z.record(id, statementSchema),
});
export type StatementCache = z.output<typeof cacheSchema>;

export const emptyCache = (): StatementCache => ({ version: 1, years: {}, statements: {} });

export function parseCache(text: string): StatementCache {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new Error(`the statement cache is not valid JSON: ${(e as Error).message}`);
  }
  const r = cacheSchema.safeParse(json);
  if (!r.success) throw new Error(`the statement cache is invalid: ${r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  return r.data;
}

/** Content with each Putnam problem's private statement attached; problems without one are unchanged. */
export function withStatements(content: Content, cache: StatementCache | undefined): Content {
  if (!cache) return content;
  return { ...content, problems: content.problems.map((p) => (p.source === "putnam" && cache.statements[p.id] ? { ...p, statement: cache.statements[p.id]!.markdown } : p)) };
}

/** What a complete cache lacks: a year with no record, or fewer than 12 statements for it. */
export function missingYears(cache: StatementCache, first = FIRST_YEAR, last = LAST_YEAR): string[] {
  const out: string[] = [];
  for (let y = first; y <= last; y++) {
    const n = Object.values(cache.statements).filter((s) => s.year === y).length;
    if (!cache.years[String(y)]) out.push(`${y}: not imported`);
    else if (n !== 12) out.push(`${y}: ${n} statements, expected 12`);
  }
  return out;
}
