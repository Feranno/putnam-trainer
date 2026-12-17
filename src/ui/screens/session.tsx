import { useState } from "preact/hooks";
import { workingMinutes } from "../../replay.ts";
import type { AttemptRecord, State } from "../../state.ts";
import { Button, Link, levelWord, useNow } from "../common.tsx";
import { clock } from "../clock.ts";
import { act, makeEvent, model, newId, type RawEvent } from "../model.ts";
import { go } from "../router.ts";

const PACKET_MINUTES = 45;

const attemptsOf = (state: State, packetId: string, ids: string[]): AttemptRecord[] =>
  ids.flatMap((pid) => (state.byProblem[pid] ?? []).map((id) => state.attempts[id]).filter((a): a is AttemptRecord => !!a && a.mode === "session" && a.packetId === packetId));

function phase(elapsedMin: number): string {
  if (elapsedMin < 5) return "Read all three problems (5 min)";
  if (elapsedMin < 40) return "Work (35 min)";
  return "Check your work (5 min)";
}

export function SessionScreen({ packetId }: { packetId: string }) {
  const m = model.value;
  const now = useNow(1000);
  const [grade, setGrade] = useState<number | null>(null);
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
        <h2>One 90-minute sitting from one old Putnam half</h2>
        <p>Two packets of three problems, 45 minutes each: read 5, work 35, check 5. No hints until a packet is graded.</p>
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
    // One problem runs at a time; the others wait paused so a packet's 45 minutes are counted once.
    ids.slice(1).forEach((id) => evs.push(makeEvent("attempt.paused", { attemptId: id })));
    await act(evs);
  };
  const focus = async (target: AttemptRecord): Promise<void> => {
    const evs: RawEvent[] = [];
    for (const a of open) {
      if (a.id === target.id && a.workStartedMs === null) evs.push(makeEvent("attempt.resumed", { attemptId: a.id }));
      if (a.id !== target.id && a.workStartedMs !== null) evs.push(makeEvent("attempt.paused", { attemptId: a.id }));
    }
    await act(evs);
  };
  const finishHalf = async (): Promise<void> => {
    if (grade === null) return;
    const used = open.reduce((n, a) => n + workingMinutes(a, clock.now().getTime()), 0);
    const evs: RawEvent[] = open.map((a) => {
      const p = state.catalog[a.problemId];
      return makeEvent("attempt.finished", { attemptId: a.id, outcome: grade >= 8 ? "solved" : "partial", minutes: Math.round((used / open.length) * 100) / 100, ...(p?.kind === "proof" ? { selfGrade: grade } : {}), ...(grade < 8 ? { missType: "execution" } : {}) });
    });
    if (current === 1) evs.push(makeEvent("packet.finished", { packetId, minutes: Math.round(used * 100) / 100 }));
    await act(evs);
    setGrade(null);
  };

  const allDone = finishedHalf(0) && finishedHalf(1);
  if (rec.finishedAt) {
    return (
      <section class="panel">
        <h2>Session finished</h2>
        <p>Both packets are graded. The hints and solutions for the problems are open now.</p>
        <ol>{rec.problemIds.map((id, i) => { const a = att[i < 3 ? 0 : 1].find((x) => x.problemId === id); return <li key={id}>{state.catalog[id]?.label} <small class="muted">{a?.outcome}{a?.selfGrade !== undefined ? ` · graded ${a.selfGrade}` : ""}</small></li>; })}</ol>
        <Link to="today" kind="primary">Today</Link>
      </section>
    );
  }
  const elapsed = startedHalf ? (now - Math.min(...att[current].map((a) => Date.parse(a.startedAt)))) / 60_000 : 0;
  return (
    <div>
      <p class="lead">Packet {current + 1} of 2 · {PACKET_MINUTES} minutes · no hints. Interrupted? This session stays on Today and resumes here.</p>
      {allDone ? (
        <section class="panel"><p>Every problem is graded. Record the session as finished.</p><Button onClick={() => act([makeEvent("packet.finished", { packetId })])}>Finish session</Button></section>
      ) : !startedHalf ? (
        <section class="panel">
          <h2>Packet {current + 1}</h2>
          <ol>{halves[current].map((id) => <li key={id}>{state.catalog[id]?.label} <small class="muted">{state.catalog[id] ? levelWord(state.catalog[id].level) : ""}</small></li>)}</ol>
          <Button onClick={startHalf}>Start packet {current + 1}</Button>
        </section>
      ) : (
        <section class="panel">
          <p class="clock-line">{Math.floor(elapsed)} min · {phase(elapsed)}</p>
          <ul class="tasks">
            {att[current].map((a) => (
              <li key={a.id} class="task row between">
                <span>{state.catalog[a.problemId]?.label} {a.finishedAt ? <small class="muted">graded</small> : a.workStartedMs === null ? <small class="muted">paused</small> : <small class="ok">working</small>}</span>
                {!a.finishedAt ? <span class="row"><Button kind="ghost" onClick={() => focus(a)} disabled={a.workStartedMs !== null}>Work on this</Button><Link to={`problem/${a.id}`}>Open</Link></span> : null}
              </li>
            ))}
          </ul>
          <span class="eyebrow">Grade this packet, 0 to 10 (8 or more counts as solved)</span>
          <div class="row">{Array.from({ length: 11 }, (_, i) => <button key={i} type="button" class={`chip ${grade === i ? "on" : ""}`} aria-pressed={grade === i} onClick={() => setGrade(i)}>{i}</button>)}</div>
          <Button disabled={grade === null} onClick={finishHalf}>{current === 0 ? "Finish packet 1" : "Finish packet 2 and the session"}</Button>
        </section>
      )}
    </div>
  );
}
