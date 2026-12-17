import type { AttemptRecord, State } from "../state.ts";
import { act, makeEvent, newId } from "./model.ts";
import { go } from "./router.ts";

export const openAttemptFor = (state: State, problemId: string): AttemptRecord | undefined =>
  (state.byProblem[problemId] ?? []).map((id) => state.attempts[id]).find((a): a is AttemptRecord => !!a && a.finishedAt === undefined);

/** Starts an attempt, or continues the open one on the same problem, and opens its screen. */
export async function startAttempt(state: State, problemId: string, mode: "learn" | "placement" | "session" | "resolve" | "review", from?: string): Promise<string> {
  const open = openAttemptFor(state, problemId);
  const id = open?.id ?? newId("a");
  if (!open) await act([makeEvent("attempt.started", { problemId, mode }, id)]);
  go(`problem/${id}${from ? `?from=${encodeURIComponent(from)}` : ""}`);
  return id;
}
