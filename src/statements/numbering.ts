/**
 * The problem labels of a year's exam, in order. Until 2025 the exam had sessions A and B of six problems;
 * from 2026 it has four sessions A-D of three. One list per year serves the parser and the cache check, so
 * neither can accept a label the other would reject.
 */
export const FIRST_SESSION_SPLIT_YEAR = 2026;

export function labelsFor(year: number): string[] {
  const sessions = year >= FIRST_SESSION_SPLIT_YEAR ? [..."ABCD"].map((s) => [s, 3] as const) : [..."AB"].map((s) => [s, 6] as const);
  return sessions.flatMap(([s, n]) => Array.from({ length: n }, (_, i) => `${s}${i + 1}`));
}

export const idFor = (year: number, label: string): string => `putnam-${year}-${label.toLowerCase()}`;
