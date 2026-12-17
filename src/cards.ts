import { createEmptyCard, fsrs, generatorParameters } from "ts-fsrs";
import { addDays, dayOf } from "./dates.ts";
import type { RecallCard, State } from "./state.ts";

// Deterministic scheduling: fuzz would make the same log replay to different due dates.
export const scheduler = fsrs(generatorParameters({ enable_fuzz: false }));

/** Adds a recall card, first asked `firstAfterDays` (default 1) after it is written, not minutes after. An existing card keeps its memory. */
export function addCard(
  s: State,
  c: Pick<RecallCard, "id" | "kind" | "problemId" | "techniqueId" | "prompt" | "answer">,
  at: string,
  firstAfterDays = 1,
): void {
  const existing = s.cards[c.id];
  if (existing) {
    existing.prompt = c.prompt;
    existing.answer = c.answer;
    return;
  }
  const fsrsCard = createEmptyCard(new Date(at));
  fsrsCard.due = new Date(Date.parse(at) + firstAfterDays * 86_400_000);
  s.cards[c.id] = { ...c, fsrs: fsrsCard, dueDay: addDays(dayOf(at), firstAfterDays), reviews: 0 };
}
