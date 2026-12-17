import { dayOf, daysBetween } from "../dates.ts";
import { UNLOCK_SCORE } from "../rules.ts";
import type { State } from "../state.ts";

export interface TransferWeek {
  week: number;
  /** The highest level among problems solved on a first attempt up to this week; null before the first one. */
  hardest: number | null;
  /** Hints used per first-attempt solve, up to this week. */
  hintsPerSolve: number | null;
  /** Median self-grade of first-attempt proofs up to this week. */
  medianGrade: number | null;
}

const median = (xs: number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
};

export const weekOf = (state: State, day: string): number => (state.startDay === undefined ? 1 : Math.floor(daysBetween(state.startDay, day) / 7) + 1);

/** Transfer on unseen problems: only each problem's first attempt counts, so a re-solve never inflates it. */
export function transferByWeek(state: State): TransferWeek[] {
  const firsts = Object.values(state.byProblem).flatMap((ids) => {
    const a = ids[0] ? state.attempts[ids[0]] : undefined;
    const p = a && state.catalog[a.problemId];
    return a?.finishedAt && p ? [{ a, p }] : [];
  });
  const last = Math.max(0, ...firsts.map(({ a }) => weekOf(state, dayOf(a.finishedAt as string))));
  const out: TransferWeek[] = [];
  for (let week = 1; week <= last; week++) {
    const upto = firsts.filter(({ a }) => weekOf(state, dayOf(a.finishedAt as string)) <= week);
    const solves = upto.filter(({ a }) => a.outcome === "solved" && (a.score ?? 0) >= UNLOCK_SCORE);
    const grades = upto.filter(({ a, p }) => p.kind === "proof" && a.selfGrade !== undefined).map(({ a }) => a.selfGrade as number);
    out.push({
      week,
      hardest: solves.length ? Math.max(...solves.map(({ p }) => p.level)) : null,
      hintsPerSolve: solves.length ? solves.reduce((n, { a }) => n + a.hints, 0) / solves.length : null,
      medianGrade: median(grades),
    });
  }
  return out;
}

export const medianOf = median;

/** Techniques mastered by the end of each week, from the first week to the latest. */
export function masteredByWeek(state: State): { week: number; mastered: number }[] {
  const weeks = Object.values(state.skills).flatMap((s) => (s.masteredAt ? [weekOf(state, dayOf(s.masteredAt))] : []));
  const last = Math.max(0, ...weeks);
  return Array.from({ length: last }, (_, i) => ({ week: i + 1, mastered: weeks.filter((w) => w <= i + 1).length }));
}
