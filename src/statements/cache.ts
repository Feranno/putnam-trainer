import { z } from "zod";
import type { Content } from "../content.ts";
import { idFor, labelsFor } from "./numbering.ts";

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
  /** The Web Archive's copy of the same PDF, a link for while the archive's own certificate fails. */
  pdfArchiveUrl: z.url(),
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

/** What a complete cache lacks or holds wrongly: for each year, exactly that year's problem ids, each with its own year and label. */
export function missingYears(cache: StatementCache, first = FIRST_YEAR, last = LAST_YEAR): string[] {
  const out: string[] = [];
  for (let y = first; y <= last; y++) {
    if (!cache.years[String(y)]) {
      out.push(`${y}: not imported`);
      continue;
    }
    const expected = labelsFor(y).map((l) => idFor(y, l));
    const held = Object.entries(cache.statements).filter(([id, st]) => st.year === y || id.startsWith(`putnam-${y}-`)).map(([id]) => id);
    for (const id of expected) if (!held.includes(id)) out.push(`${y}: missing ${id}`);
    for (const id of held) if (!expected.includes(id)) out.push(`${y}: unexpected ${id}`);
    for (const id of held) {
      const st = cache.statements[id]!;
      if (st.year !== y || id !== idFor(y, st.label)) out.push(`${id}: stored as year ${st.year} label ${st.label}`);
    }
  }
  return out;
}
