import type { TodayPlan } from "../plan.ts";
import { parseCache, type StatementCache } from "./cache.ts";
import { renderMarkdown } from "./markdown.ts";

/** Problem ids a plan puts in front of the learner, in plan order and without repeats. */
export function planProblemIds(plan: TodayPlan): string[] {
  const ids = plan.items.flatMap((i) => [i.problemId ?? [], i.problemIds ?? [], i.packets?.flat() ?? []].flat());
  return [...new Set(ids)];
}

export interface StatementView {
  id: string;
  label: string;
  html: string;
  figure: boolean;
  pdfUrl: string;
  pdfArchiveUrl: string;
}

/**
 * One problem's private statement. It carries no link to the solutions: the attempt screen reveals those only
 * through its own solution gate, from the problem's `solutionUrl` in the content.
 */
export function statementViewFor(cache: StatementCache | undefined, id: string): StatementView | undefined {
  const s = cache?.statements[id];
  return s ? { id, label: `Putnam ${s.year} ${s.label}`, html: renderMarkdown(s.markdown), figure: s.figure, pdfUrl: s.pdfUrl, pdfArchiveUrl: s.pdfArchiveUrl } : undefined;
}

/**
 * The private statements for the plan's problems, then any `extra` ids the learner asked to see; a problem with
 * no cached statement has no view.
 */
export function statementViews(plan: TodayPlan, cache: StatementCache | undefined, extra: string[] = []): StatementView[] {
  if (!cache) return [];
  return [...new Set([...planProblemIds(plan), ...extra])].flatMap((id) => statementViewFor(cache, id) ?? []);
}

/** Reads the private cache through the local server: undefined when it has none, an error for any other failure. */
export async function loadStatementCache(base = ""): Promise<StatementCache | undefined> {
  const r = await fetch(`${base}/api/statements`);
  if (r.status === 404) return undefined;
  if (!r.ok) throw new Error(`GET /api/statements answered ${r.status}`);
  return parseCache(await r.text());
}
