import type { AttemptRecord, State } from "../state.ts";
import { act, makeEvent, newId } from "./model.ts";
import { go } from "./router.ts";

/** What an attempt is for. A resumed attempt must belong to the same activity and packet, or replay credits the work elsewhere. */
export interface Context {
  activity?: AttemptRecord["activity"];
  packetId?: string;
}

export const openAttemptFor = (state: State, problemId: string, mode?: AttemptRecord["mode"], ctx: Context = {}): AttemptRecord | undefined =>
  (state.byProblem[problemId] ?? [])
    .map((id) => state.attempts[id])
    .find((a): a is AttemptRecord => !!a && a.finishedAt === undefined && (mode === undefined || a.mode === mode) && (ctx.activity === undefined || a.activity === ctx.activity) && (ctx.packetId === undefined || a.packetId === ctx.packetId));

/** Starts an attempt, or continues the open one for the same problem, mode and activity, and opens its screen. */
export async function startAttempt(state: State, problemId: string, mode: AttemptRecord["mode"], from?: string, ctx: Context = {}): Promise<string> {
  const open = openAttemptFor(state, problemId, mode, ctx);
  const id = open?.id ?? newId("a");
  if (!open) await act([makeEvent("attempt.started", { problemId, mode }, id)]);
  go(`problem/${id}${from ? `?from=${encodeURIComponent(from)}` : ""}`);
  return id;
}
