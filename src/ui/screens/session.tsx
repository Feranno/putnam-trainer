import { useState } from "preact/hooks";
import { workingMinutes } from "../../replay.ts";
import { PROOF_GRADES, PROOF_SOLVE_GRADE, PUTNAM_QUARTER_MINUTES } from "../../rules.ts";
import { unavailable } from "../../skills.ts";
import type { AttemptRecord, State } from "../../state.ts";
import { Button, Link, levelWord, useNow } from "../common.tsx";
import { clock, localIso } from "../clock.ts";
import { act, makeEvent, model, newId, type RawEvent } from "../model.ts";
import { go } from "../router.ts";
import { reviewInBackground } from "../review.tsx";
import { pendingProofEvent } from "./proof.tsx";

const PACKET_MINUTES = PUTNAM_QUARTER_MINUTES;

/** The 0-10 Putnam grade an attempt earned: the self-grade of a proof, otherwise 10 for a solve and 0 for the rest. */
const gradeOf = (a: AttemptRecord): number => a.grade ?? (a.outcome === "solved" ? 10 : 0);
const total = (list: AttemptRecord[]): number => list.reduce((n, a) => n + gradeOf(a), 0);

const attemptsOf = (state: State, packetId: string, ids: string[]): AttemptRecord[] =>
  ids.flatMap((pid) => (state.byProblem[pid] ?? []).map((id) => state.attempts[id]).filter((a): a is AttemptRecord => !!a && a.mode === "session" && a.packetId === packetId));

/** The instant a packet's 90 minutes end: counted from its first problem still open. Work is credited only up to it. */
export function sessionCutoffMs(state: State, a: AttemptRecord): number {
  const start = Math.min(...Object.values(state.attempts).filter((o) => o.packetId === a.packetId && o.mode === "session" && !o.finishedAt).map((o) => Date.parse(o.startedAt)));
  return start + PACKET_MINUTES * 60_000;
}
export const sessionTimeUp = (state: State, a: AttemptRecord, nowMs: number): boolean => nowMs >= sessionCutoffMs(state, a);

function phase(elapsedMin: number): string {
  if (elapsedMin < 10) return "Read all three problems (10 min)";
  if (elapsedMin < 80) return "Work (70 min)";
  return "Check your work (10 min)";
}

export function SessionScreen({ packetId }: { packetId: string }) {
  const m = model.value;
  const now = useNow(1000);
  const [grades, setGrades] = useState<Record<string, number>>({});
  if (!m) return null;
  const state = m.loaded.state;
  const rec = state.packets[packetId];
  const item = m.plan.items.find((i) => i.kind === "session");

  if (!rec || rec.kind !== "session") {
    if (!item?.packets) return <section class="panel"><p>No weekly session is open. {m.plan.notices[0] ?? "It appears on Today in week 8 or later, once the proof gate is open."}</p><Link to="today">Back to Today</Link></section>;
    const ids = [...item.packets[0], ...item.packets[1]];
    return (
      <section class="panel">
        <span class="eyebrow">Weekly session</span>
        <h2>The weekly sitting: one old Putnam half in two packets</h2>
        <p>Two packets of three problems, 90 minutes each: read 10, work 70, check 10. Each packet is its own sitting; the second may wait for a later day. No hints until a packet is graded.</p>
        <ol>{ids.map((id) => <li key={id}>{state.catalog[id]?.label ?? id}</li>)}</ol>
        <Button onClick={async () => { const id = `session-${m.today}-${newId("s").slice(2, 6)}`; await act([makeEvent("packet.started", { packetId: id, kind: "session", problemIds: ids })]); go(`session/${id}`); }}>Start the session</Button>
      </section>
    );
  }

  const halves: [string[], string[]] = [rec.problemIds.slice(0, 3), rec.problemIds.slice(3, 6)];
  const att: [AttemptRecord[], AttemptRecord[]] = [attemptsOf(state, packetId, halves[0]), attemptsOf(state, packetId, halves[1])];
  const finishedHalf = (k: 0 | 1): boolean => att[k].length === 3 && att[k].every((a) => a.finishedAt);
  const current: 0 | 1 = finishedHalf(0) ? 1 : 0;
  const open = att[current].filter((a) => !a.finishedAt);
  const startedHalf = att[current].length > 0;
  const startHalf = async (): Promise<void> => {
    const evs: RawEvent[] = [];
    const ids = halves[current].map(() => newId("a"));
    halves[current].forEach((pid, i) => evs.push(makeEvent("attempt.started", { problemId: pid, mode: "session" }, ids[i])));
    // One problem runs at a time; the others wait paused so a packet's 90 minutes are counted once.
    ids.slice(1).forEach((id) => evs.push(makeEvent("attempt.paused", { attemptId: id })));
    await act(evs);
  };
  const focus = async (target: AttemptRecord): Promise<void> => {
    // Read when pressed: a click before the screen's next tick must not switch problems after the 90 minutes.
    const fresh = model.value?.loaded.state.attempts[target.id];
    if (!fresh || sessionTimeUp(model.value!.loaded.state, fresh, clock.now().getTime())) return;
    const evs: RawEvent[] = [];
    for (const a of open) {
      if (a.id === target.id && a.workStartedMs === null) evs.push(makeEvent("attempt.resumed", { attemptId: a.id }));
      if (a.id !== target.id && a.workStartedMs !== null) evs.push(makeEvent("attempt.paused", { attemptId: a.id }));
    }
    await act(evs);
  };
  const graded = open.every((a) => grades[a.id] !== undefined);
  const finishHalf = async (): Promise<void> => {
    if (!graded) return;
    const nowMs = clock.now().getTime();
    // Replay credits the time between logged timestamps, so a problem still running at the cutoff is paused there, and the grade keeps its true time.
    const cutoff = open[0] ? sessionCutoffMs(state, open[0]) : nowMs;
    const minutesOf = (a: AttemptRecord): number => Math.round(workingMinutes(a, Math.min(nowMs, cutoff)) * 100) / 100;
    const stops: RawEvent[] = nowMs > cutoff ? open.filter((a) => a.workStartedMs !== null).map((a) => makeEvent("attempt.paused", { at: localIso(new Date(cutoff)), attemptId: a.id })) : [];
    // Each problem is finished with its own grade and its own working minutes.
    const evs: RawEvent[] = open.flatMap((a) => {
      const g = grades[a.id] as number;
      const p = state.catalog[a.problemId];
      // Proof text left in the editor is saved with the finish, as on the problem screen.
      const saved = p?.kind === "proof" ? pendingProofEvent(a.id) : undefined;
      return [...(saved ? [saved] : []), makeEvent("attempt.finished", { attemptId: a.id, outcome: g >= PROOF_SOLVE_GRADE ? "solved" : "partial", minutes: minutesOf(a), ...(p?.kind === "proof" ? { selfGrade: g } : {}), ...(g < PROOF_SOLVE_GRADE ? { missType: "execution" } : {}) })];
    });
    // packet.finished carries the whole session's working time: this half's open attempts plus the first half's finished ones.
    const all = [...att[0], ...att[1]];
    if (current === 1) evs.push(makeEvent("packet.finished", { packetId, minutes: Math.round(all.reduce((n, a) => n + (a.finishedAt ? (a.minutes ?? 0) : minutesOf(a)), 0) * 100) / 100 }));
    const ok = await act([...stops, ...evs]);
    if (ok) reviewInBackground(open.filter((a) => state.catalog[a.problemId]?.kind === "proof").map((a) => a.id));
    setGrades({});
  };

  const allDone = finishedHalf(0) && finishedHalf(1);
  // A session saved before one of its problems left practice is read-only: what was recorded stays, and no problem of it is worked, graded or finished any more.
  const gone = rec.problemIds.filter((pid) => unavailable(state, pid));
  if (!rec.finishedAt && gone.length > 0) {
    return (
      <section class="panel">
        <h2>Weekly session no longer open</h2>
        <p>{gone.map((id) => state.catalog[id]?.label ?? id).join(", ")} {gone.length === 1 ? "has" : "have"} left practice, so this saved session cannot be worked or finished. What you recorded stays in your log.</p>
        <ol>{rec.problemIds.map((id) => { const a = att[rec.problemIds.indexOf(id) < 3 ? 0 : 1].find((x) => x.problemId === id); return <li key={id}>{state.catalog[id]?.label ?? id} <small class="muted">{a?.finishedAt ? `graded ${gradeOf(a)} of 10 · ${a.minutes?.toFixed(0)} min` : "not finished"}</small></li>; })}</ol>
        <Link to="today">Back to Today</Link>
      </section>
    );
  }
  if (rec.finishedAt) {
    return (
      <section class="panel">
        <h2>Session finished</h2>
        <p>Both packets are graded. The hints and solutions for the problems are open now.</p>
        <p>Packet 1: <b>{total(att[0])} of 30</b> · Packet 2: <b>{total(att[1])} of 30</b> · Session: <b>{total([...att[0], ...att[1]])} of 60</b></p>
        <ol>{rec.problemIds.map((id, i) => { const a = att[i < 3 ? 0 : 1].find((x) => x.problemId === id); return <li key={id}>{state.catalog[id]?.label} <small class="muted">{a ? `graded ${gradeOf(a)} of 10 · ${a.minutes?.toFixed(0)} min` : ""}</small> {a ? <Link to={`problem/${a.id}`}>Hints and solution</Link> : null}</li>; })}</ol>
        <Link to="today" kind="primary">Today</Link>
      </section>
    );
  }
  const elapsed = startedHalf ? Math.min(PACKET_MINUTES, (now - Math.min(...att[current].map((a) => Date.parse(a.startedAt)))) / 60_000) : 0;
  const timeUp = elapsed >= PACKET_MINUTES;
  return (
    <div>
      <p class="lead">Packet {current + 1} of 2 · {PACKET_MINUTES} minutes · no hints. Interrupted? This session stays on Today and resumes here.</p>
      {current === 1 ? (
        <section class="panel" aria-label="Packet 1 graded">
          <p>Packet 1 scored <b>{total(att[0])} of 30</b>. Its hints and solutions are open.</p>
          <ul class="tasks">{att[0].map((a) => <li key={a.id} class="task row between"><span>{state.catalog[a.problemId]?.label} <small class="muted">graded {gradeOf(a)} of 10</small></span><Link to={`problem/${a.id}`}>Hints and solution</Link></li>)}</ul>
        </section>
      ) : null}
      {allDone ? (
        <section class="panel"><p>Every problem is graded. Record the session as finished.</p><Button onClick={() => act([makeEvent("packet.finished", { packetId, minutes: Math.round([...att[0], ...att[1]].reduce((n, a) => n + (a.minutes ?? 0), 0) * 100) / 100 })])}>Finish session</Button></section>
      ) : !startedHalf ? (
        <section class="panel">
          <h2>Packet {current + 1}</h2>
          <ol>{halves[current].map((id) => <li key={id}>{state.catalog[id]?.label} <small class="muted">{state.catalog[id] ? levelWord(state.catalog[id].level) : ""}</small></li>)}</ol>
          <Button onClick={startHalf}>Start packet {current + 1}</Button>
        </section>
      ) : (
        <section class="panel">
          <p class="clock-line">{timeUp ? `${PACKET_MINUTES} min · Time is up: grade each problem now. Work after this is not counted.` : `${Math.floor(elapsed)} min · ${phase(elapsed)}`}</p>
          <ul class="tasks">
            {att[current].map((a) => (
              <li key={a.id} class="task row between">
                <span>{state.catalog[a.problemId]?.label} {a.finishedAt ? <small class="muted">graded {gradeOf(a)} of 10</small> : a.workStartedMs === null ? <small class="muted">paused</small> : <small class="ok">working</small>}</span>
                {!a.finishedAt ? <span class="row"><Button kind="ghost" onClick={() => focus(a)} disabled={a.workStartedMs !== null || timeUp}>Work on this</Button><Link to={`problem/${a.id}`}>Open</Link></span> : <Link to={`problem/${a.id}`}>Hints and solution</Link>}
              </li>
            ))}
          </ul>
          <span class="eyebrow">Grade each problem: 0, 1, 2, 8, 9 or 10 (8 or more counts as solved)</span>
          {open.map((a) => (
            <div key={a.id} class="row" role="group" aria-label={`Grade for ${state.catalog[a.problemId]?.label}`}>
              <span>{state.catalog[a.problemId]?.label}</span>
              {PROOF_GRADES.map((i) => <button key={i} type="button" class={`chip ${grades[a.id] === i ? "on" : ""}`} aria-pressed={grades[a.id] === i} onClick={() => setGrades({ ...grades, [a.id]: i })}>{i}</button>)}
            </div>
          ))}
          <Button disabled={!graded} onClick={finishHalf}>{current === 0 ? "Finish packet 1" : "Finish packet 2 and the session"}</Button>
        </section>
      )}
    </div>
  );
}
