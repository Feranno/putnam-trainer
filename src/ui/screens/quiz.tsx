import { outcomeLabel } from "../../replay.ts";
import { QUIZ_MAX_PROBLEMS } from "../../rules.ts";
import type { State } from "../../state.ts";
import { offerable, unavailable } from "../../skills.ts";
import { startAttempt } from "../actions.ts";
import { Button, Link, techName, useNow } from "../common.tsx";
import { clock } from "../clock.ts";
import { act, makeEvent, model, newId } from "../model.ts";
import { prefs } from "../prefs.ts";
import { go } from "../router.ts";

/** Milliseconds left of the quiz's stated limit; 0 once it has passed. */
export function quizLeftMs(state: State, packetId: string, now: number): number {
  const quiz = state.quizzes.find((q) => q.packetId === packetId);
  return quiz ? Math.max(0, prefs.value.quizMinutes * 60_000 - (now - Date.parse(quiz.startedAt))) : 0;
}

export function QuizScreen({ packetId }: { packetId: string }) {
  const m = model.value;
  const now = useNow(1000);
  if (!m) return null;
  const state = m.loaded.state;
  const packet = state.packets[packetId];
  const quiz = state.quizzes.find((q) => q.packetId === packetId);
  if (!packet || !quiz) return <section class="panel"><p>This quiz is not in your log.</p><Link to="today">Back to Today</Link></section>;
  const attemptFor = (pid: string) => (state.byProblem[pid] ?? []).map((id) => state.attempts[id]).find((a) => a?.packetId === packetId);
  const startable = packet.problemIds.filter((pid) => attemptFor(pid)?.finishedAt || !unavailable(state, pid));
  const skippedNow = packet.problemIds.filter((pid) => !startable.includes(pid));
  const done = startable.filter((pid) => attemptFor(pid)?.finishedAt).length;
  const left = quizLeftMs(state, packetId, now);
  const finished = !!packet.finishedAt;
  const retakeIds = packet.problemIds.filter((pid) => offerable(state.catalog[pid]));
  const missed = quiz.results.filter((r) => !r.passed);
  const waiting = state.followups.some((f) => f.kind === "quiz-miss" && f.techniqueIds.some((t) => missed.some((x) => x.techniqueId === t)));
  return (
    <div>
      <p class="lead">A timed quiz of {packet.problemIds.length} short problems over techniques you mastered since the last one. No hints, no notes.</p>
      {!finished ? <p class="clock-line" aria-label="Time left">{left > 0 ? `${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, "0")} left` : "Time is up. No new problem can be started; finish now and unfinished problems count as missed, with nothing taken away."}</p> : null}
      <ul class="tasks">
        {packet.problemIds.slice(0, QUIZ_MAX_PROBLEMS).map((pid, i) => {
          const a = attemptFor(pid);
          return (
            <li key={pid} class="task row between">
              <span>{i + 1}. {state.catalog[pid]?.label ?? pid} {a?.finishedAt ? <small class="muted">{outcomeLabel(a, state.catalog[pid])}</small> : null}</span>
              {!finished && !a?.finishedAt && unavailable(state, pid) ? <small class="muted">no longer offered</small> : !finished && !a?.finishedAt ? <Button disabled={left === 0} onClick={() => { const st = model.value?.loaded.state; if (!st || st.packets[packetId]?.finishedAt || quizLeftMs(st, packetId, clock.now().getTime()) === 0) return; void startAttempt(st, pid, "learn", `quiz/${packetId}`, { activity: "quiz", packetId }); }}>{a ? "Continue" : "Start"}</Button> : null}
            </li>
          );
        })}
      </ul>
      {!finished ? <Button disabled={done < startable.length && left > 0} onClick={() => act([makeEvent("packet.finished", { packetId, ...(skippedNow.length > 0 ? { skipped: skippedNow } : {}) })])}>Finish quiz ({done} of {startable.length} done)</Button> : null}
      {finished ? (
        <section class="panel" aria-label="Quiz result">
          <h2>Result</h2>
          <ul class="list">{quiz.results.map((r) => <li key={r.techniqueId}>{techName(state, r.techniqueId)}: <b class={r.passed ? "ok" : ""}>{r.passed ? "passed" : "missed"}</b></li>)}</ul>
          {missed.length > 0 ? <p>Missed techniques come back as reviews tomorrow. Nothing is taken away.</p> : quiz.results.length === 0 ? <p>No problem of this quiz could be taken, so nothing was marked.</p> : <p>Every technique passed.</p>}
          <div class="row">
            <Link to="today" kind="primary">Today</Link>
            {retakeIds.length > 0 ? <Button kind="ghost" disabled={waiting} title={waiting ? "A retake opens after you have reviewed the missed techniques" : undefined} onClick={async () => { const id = `quiz-${newId("r")}`; await act([makeEvent("packet.started", { packetId: id, kind: "timed", problemIds: retakeIds })]); go(`quiz/${id}`); }}>Retake (optional, after review)</Button> : <small class="muted">Every problem of this quiz has left practice, so it cannot be retaken.</small>}
          </div>
        </section>
      ) : null}
    </div>
  );
}
