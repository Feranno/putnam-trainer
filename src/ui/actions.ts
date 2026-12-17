import type { AttemptRecord, State } from "../state.ts";
import { act, makeEvent, newId } from "./model.ts";
import { go } from "./router.ts";
import { offerable } from "../skills.ts";

/** What an attempt is for. A resumed attempt must belong to the same activity and packet, or replay credits the work elsewhere. */
export interface Context {
  activity?: AttemptRecord["activity"];
  packetId?: string;
  /** Only an attempt begun at or after this time (ms) is resumed. */
  since?: number;
  /** A triage packet the attempt is practised for. Its id prefixes the attempt's id, which is how the log records membership. */
  timedPacket?: string;
}

/** The triage packet an attempt was started for: the packet whose id begins the attempt's own id. */
export const timedPacketOf = (state: State, a: AttemptRecord): string | undefined =>
  Object.keys(state.packets).find((id) => state.packets[id]?.kind === "timed" && id.startsWith("timed-") && a.id.startsWith(`${id}-`));

export const openAttemptFor = (state: State, problemId: string, mode?: AttemptRecord["mode"], ctx: Context = {}): AttemptRecord | undefined =>
  (state.byProblem[problemId] ?? [])
    .map((id) => state.attempts[id])
    .find((a): a is AttemptRecord => !!a && a.finishedAt === undefined && (mode === undefined || a.mode === mode) && (ctx.activity === undefined ? a.activity !== "quiz" : a.activity === ctx.activity) && (ctx.packetId === undefined || a.packetId === ctx.packetId) && (ctx.since === undefined || Date.parse(a.startedAt) >= ctx.since) && (ctx.timedPacket === undefined || a.id.startsWith(`${ctx.timedPacket}-`)));

/** Starts an attempt, or continues the open one for the same problem, mode and activity, and opens its screen. */
export async function startAttempt(state: State, problemId: string, mode: AttemptRecord["mode"], from?: string, ctx: Context = {}): Promise<string> {
  // Replay credits any new learn or review attempt on a problem of the open quiz to that quiz, so ordinary entries go through the quiz.
  const quiz = state.quizzes.find((q) => !state.packets[q.packetId]?.finishedAt);
  if (ctx.activity !== "quiz" && quiz?.problemIds.includes(problemId) && mode !== "session" && mode !== "placement") {
    go(`quiz/${quiz.packetId}`);
    return "";
  }
  const open = openAttemptFor(state, problemId, mode, ctx);
  // Retired and exam problems stay readable in the log but are never begun as new practice, whatever old packet or record names them.
  const known = state.catalog[problemId];
  if (!open && known && mode !== "exam" && !offerable(known)) {
    go("today");
    return "";
  }
  const id = open?.id ?? newId(ctx.timedPacket ?? "a");
  if (!open) await act([makeEvent("attempt.started", { problemId, mode }, id)]);
  go(`problem/${id}${from ? `?from=${encodeURIComponent(from)}` : ""}`);
  return id;
}
