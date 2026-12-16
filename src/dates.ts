// Dates are plain "YYYY-MM-DD" strings in the writer's local calendar.
// An event's `at` carries its UTC offset, so its first ten characters are the local day it happened.

export type Day = string;

export const dayOf = (at: string): Day => at.slice(0, 10);

export function offsetMinutes(at: string): number {
  const m = /([+-])(\d{2}):(\d{2})$/.exec(at);
  if (!m) return 0; // "Z"
  const sign = m[1] === "-" ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3]));
}

/** The calendar day an instant falls on at a given UTC offset. */
export function dayAtOffset(instant: Date, offsetMin: number): Day {
  return new Date(instant.getTime() + offsetMin * 60_000).toISOString().slice(0, 10);
}

const MS_PER_DAY = 86_400_000;
const utc = (d: Day): number => Date.parse(`${d}T00:00:00Z`);

export function addDays(d: Day, n: number): Day {
  return new Date(utc(d) + n * MS_PER_DAY).toISOString().slice(0, 10);
}

export function daysBetween(from: Day, to: Day): number {
  return Math.round((utc(to) - utc(from)) / MS_PER_DAY);
}

/** Monday is 0 and Sunday is 6. */
export function weekdayMon0(d: Day): number {
  return (new Date(utc(d)).getUTCDay() + 6) % 7;
}
