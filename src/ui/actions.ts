import type { AttemptRecord, State } from "../state.ts";
import { act, makeEvent, newId } from "./model.ts";
import { go } from "./router.ts";

/** What an attempt is for. A resumed attempt must belong to the same activity and packet, or replay credits the work elsewhere. */
export interface Context {
  activity?: AttemptRecord["activity"];
  packetId?: string;
  /** Only an attempt begun at or after this time (ms) is resumed. */
  since?: number;
  /** A triage packet the attempt is practised for; the problem screen shows its time. */
  timedPacket?: string;
}

export const openAttemptFor = (state: State, problemId: string, mode?: AttemptRecord["mode"], ctx: Context = {}): AttemptRecord | undefined =>
  (state.byProblem[problemId] ?? [])
    .map((id) => state.attempts[id])
    .find((a): a is AttemptRecord => !!a && a.finishedAt === undefined && (mode === undefined || a.mode === mode) && (ctx.activity === undefined ? a.activity !== "quiz" : a.activity === ctx.activity) && (ctx.packetId === undefined || a.packetId === ctx.packetId) && (ctx.since === undefined || Date.parse(a.startedAt) >= ctx.since));

/** Starts an attempt, or continues the open one for the same problem, mode and activity, and opens its screen. */
export async function startAttempt(state: State, problemId: string, mode: AttemptRecord["mode"], from?: string, ctx: Context = {}): Promise<string> {
  // Replay credits any new learn or review attempt on a problem of the open quiz to that quiz, so ordinary entries go through the quiz.
  const quiz = state.quizzes.find((q) => !state.packets[q.packetId]?.finishedAt);
  if (ctx.activity !== "quiz" && quiz?.problemIds.includes(problemId) && mode !== "session" && mode !== "placement") {
    go(`quiz/${quiz.packetId}`);
    return "";
  }
  const open = openAttemptFor(state, problemId, mode, ctx);
  const id = open?.id ?? newId("a");
  if (!open) await act([makeEvent("attempt.started", { problemId, mode }, id)]);
  const query = [from ? `from=${encodeURIComponent(from)}` : "", ctx.timedPacket ? `packet=${encodeURIComponent(ctx.timedPacket)}` : ""].filter(Boolean).join("&");
  go(`problem/${id}${query ? `?${query}` : ""}`);
  return id;
}
