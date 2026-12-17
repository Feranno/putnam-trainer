import type { Problem } from "./content.ts";
import { ancestorDepths } from "./graph.ts";
import { UNLOCK_SCORE } from "./rules.ts";
import type { State } from "./state.ts";

export interface PlacementReport {
  /** Techniques placement showed you know, with the prerequisites of each solved problem's techniques. */
  mastered: string[];
  /** Techniques you can start now: every prerequisite is mastered. */
  ready: string[];
  /** Techniques of missed problems, and the prerequisites of those you have not mastered. */
  gaps: string[];
}

const missedProblems = (state: State): Problem[] =>
  state.placement.results.filter((r) => (r.score ?? 0) < UNLOCK_SCORE).flatMap((r) => (state.catalog[r.problemId] ? [state.catalog[r.problemId] as Problem] : []));

export function placementReport(state: State): PlacementReport {
  const ids = state.content.techniques.map((t) => t.id);
  const gaps = new Set<string>();
  for (const p of missedProblems(state)) {
    for (const t of p.techniques) {
      if (state.skills[t]?.status !== "mastered") gaps.add(t);
      for (const q of ancestorDepths(state.content.techniques, t).keys()) if (state.skills[q]?.status !== "mastered") gaps.add(q);
    }
  }
  return {
    mastered: ids.filter((t) => state.skills[t]?.status === "mastered"),
    ready: ids.filter((t) => state.skills[t]?.status === "ready" && !gaps.has(t)),
    gaps: ids.filter((t) => gaps.has(t)),
  };
}

/**
 * After a missed placement problem, the next problem comes from a prerequisite of what it used: the nearest prerequisite
 * you have not mastered and not yet been probed on, then its easiest untried problem. Undefined when the placement has
 * no miss to follow or no such problem exists.
 */
export function nextPlacementProblem(state: State): Problem | undefined {
  const pl = state.placement;
  if (!pl.packetId || pl.done) return undefined;
  const asked = new Set([...pl.problemIds, ...pl.probeIds]);
  const probed = new Set([...asked].flatMap((id) => state.catalog[id]?.techniques ?? []));
  for (const miss of missedProblems(state)) {
    const wanted = new Map<string, number>();
    for (const t of miss.techniques) {
      for (const [q, depth] of ancestorDepths(state.content.techniques, t)) {
        if (state.skills[q]?.status !== "mastered" && !probed.has(q)) wanted.set(q, Math.min(wanted.get(q) ?? Infinity, depth));
      }
    }
    const order = [...wanted.entries()].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
    for (const [q] of order) {
      const pick = Object.values(state.catalog)
        // Placement samples the contest problems of levels 1-6: no Putnam problem and no ladder-only practice.
        .filter((p) => p.source !== "putnam" && !p.exam && !p.withheld && !p.ladderOnly && p.techniques.includes(q) && !asked.has(p.id) && !state.byProblem[p.id]?.length)
        .sort((a, b) => a.rating - b.rating || (a.id < b.id ? -1 : 1))[0];
      if (pick) return pick;
    }
  }
  return undefined;
}
