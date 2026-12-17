// The comparison the key audit makes between a committed key and one independent reading, kept apart from the network reads so a test can run it.

const integer = (text: string): string => String(Number.parseInt(text, 10));

/** AIME answers are integers (the 2025 dataset writes some with a unit); every other source answers with a letter or a short value. */
export const normalise = (source: string, answer: string): string => (source === "aime" ? integer(answer) : answer.toUpperCase());

/**
 * The choices a reading accepts. The AoPS wiki sometimes records that the contest accepted two choices ("D or E (both were accepted)") or none
 * ("None of the official answer choices were correct"); every other reading is one answer. undefined means no choice was correct.
 */
export function acceptedBy(source: string, reading: string): string[] | undefined {
  if (/NONE OF THE/i.test(reading)) return undefined;
  if (/\bOR\b/i.test(reading)) return source === "aime" ? (reading.match(/\d{1,3}/g) ?? []).map(integer) : (reading.toUpperCase().match(/\b[A-E]\b/g) ?? []);
  return [normalise(source, reading)];
}

/** What is wrong with a committed key (answer plus alsoAccepted) against one reading, or undefined when the accepted sets are the same. */
export function disagreement(source: string, answer: string, alsoAccepted: readonly string[], reading: string): string | undefined {
  const theirs = acceptedBy(source, reading);
  if (theirs === undefined) return "flawed";
  const ours = new Set([answer, ...alsoAccepted].map((a) => normalise(source, a)));
  const missing = theirs.filter((x) => !ours.has(x));
  const extra = [...ours].filter((x) => !theirs.includes(x));
  if (missing.length === 0 && extra.length === 0) return undefined;
  return `accepts ${[...ours].sort().join(" or ")}, reading accepts ${[...theirs].sort().join(" or ")}${missing.length ? ` (missing ${missing.join(", ")})` : ""}${extra.length ? ` (not accepted by the reading: ${extra.join(", ")})` : ""}`;
}
