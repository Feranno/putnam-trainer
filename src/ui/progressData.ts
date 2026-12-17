import { dayOf, daysBetween } from "../dates.ts";
import { isSolve } from "../replay.ts";
import type { State } from "../state.ts";

export interface TransferWeek {
  week: number;
  /** Problems seen for the first time and finished in this week, and how many of them were solves. */
  attempted: number;
  solved: number;
  /** The highest level solved on a first attempt in this week; null when none was. */
  hardest: number | null;
  /** Hints used per first-attempt solve in this week. */
  hintsPerSolve: number | null;
  /** Median self-grade of first-attempt proofs finished in this week. */
  medianGrade: number | null;
}

const median = (xs: number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
};

export const weekOf = (state: State, day: string): number => (state.startDay === undefined ? 1 : Math.floor(daysBetween(state.startDay, day) / 7) + 1);

/** Transfer on problems you had not seen: only each problem's first attempt counts, and each week stands on its own. */
export function transferByWeek(state: State, today?: string): TransferWeek[] {
  const firsts = Object.values(state.byProblem).flatMap((ids) => {
    const a = ids[0] ? state.attempts[ids[0]] : undefined;
    const p = a && state.catalog[a.problemId];
    return a?.finishedAt && p ? [{ a, p, week: weekOf(state, dayOf(a.finishedAt)) }] : [];
  });
  const last = Math.max(0, ...firsts.map((f) => f.week), ...(today && firsts.length > 0 ? [weekOf(state, today)] : []));
  return Array.from({ length: last }, (_, i) => {
    const week = i + 1;
    const inWeek = firsts.filter((f) => f.week === week);
    // The kernel's own solve predicate, so a correct answer found with a hint counts as the planner counts it.
    const solves = inWeek.filter(({ a, p }) => isSolve(a, p));
    const grades = inWeek.filter(({ a, p }) => p.kind === "proof" && a.selfGrade !== undefined).map(({ a }) => a.selfGrade as number);
    return {
      week,
      attempted: inWeek.length,
      solved: solves.length,
      hardest: solves.length ? Math.max(...solves.map(({ p }) => p.level)) : null,
      hintsPerSolve: solves.length ? solves.reduce((n, { a }) => n + a.hints, 0) / solves.length : null,
      medianGrade: median(grades),
    };
  });
}

export const medianOf = median;

/** Techniques mastered by the end of each week, from the first week through the current one, so a flat stretch shows as a plateau. */
export function masteredByWeek(state: State, today?: string): { week: number; mastered: number }[] {
  const weeks = Object.values(state.skills).flatMap((s) => (s.masteredAt ? [weekOf(state, dayOf(s.masteredAt))] : []));
  const last = Math.max(0, ...weeks, ...(today && weeks.length > 0 ? [weekOf(state, today)] : []));
  return Array.from({ length: last }, (_, i) => ({ week: i + 1, mastered: weeks.filter((w) => w <= i + 1).length }));
}
