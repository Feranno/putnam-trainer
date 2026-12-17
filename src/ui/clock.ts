/** The one source of the current time, replaced by tests and by journeys that need a fixed day. */
export const clock = { now: (): Date => new Date() };

/** An ISO time in the writer's local zone, with its UTC offset: the date part of an event's `at` is the local day. */
export function localIso(d: Date): string {
  const p = (n: number, w = 2): string => String(n).padStart(w, "0");
  const off = -d.getTimezoneOffset();
  const sign = off < 0 ? "-" : "+";
  const a = Math.abs(off);
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${sign}${p(Math.floor(a / 60))}:${p(a % 60)}`;
}

export const localDay = (d: Date): string => localIso(d).slice(0, 10);
