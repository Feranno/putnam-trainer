import type { Technique } from "./schema.ts";

/** Prerequisites of a technique by graph depth: depth 1 are direct ones. Each technique appears once, at its nearest depth. */
export function ancestorDepths(techniques: readonly Technique[], id: string): Map<string, number> {
  const byId = new Map(techniques.map((t) => [t.id, t]));
  const out = new Map<string, number>();
  let level = [id];
  for (let depth = 1; level.length > 0; depth++) {
    const next: string[] = [];
    for (const cur of level) {
      for (const q of byId.get(cur)?.prerequisites ?? []) {
        if (q === id || out.has(q)) continue;
        out.set(q, depth);
        next.push(q);
      }
    }
    level = next;
  }
  return out;
}

/**
 * Whether the content defines prerequisite edges. A flat technique list has no order to teach in, so technique memory,
 * lessons, technique reviews and quizzes stay out of the plan until PUT-4's content adds edges; mastery is still tracked.
 */
export const hasGraph = (techniques: readonly Technique[]): boolean => techniques.some((t) => t.prerequisites.length > 0);
