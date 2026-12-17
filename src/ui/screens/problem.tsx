import { unavailable } from "../../skills.ts";
import { useEffect, useState } from "preact/hooks";
import type { Problem } from "../../content.ts";
import { outcomeLabel, workingMinutes } from "../../replay.ts";
import { canOpenSolution, canRevealHint, hintUnlockMinutes, problemMinutes, MISS_TYPES, PROOF_GRADES, PROOF_SOLVE_GRADE, solutionUnlockMinutes, type MissType } from "../../rules.ts";
import type { AttemptRecord, State } from "../../state.ts";
import { Button, Link, levelWord, Md, minutesText, SafeLink, techName, TRACK_NAME, useNow } from "../common.tsx";
import { timedPacketOf } from "../actions.ts";
import { clock, localIso } from "../clock.ts";
import { act, makeEvent, model } from "../model.ts";
import { prefs, setPref } from "../prefs.ts";
import { go } from "../router.ts";
import { ReviewPanel, reviewInBackground } from "../review.tsx";
import { pendingProofEvent, ProofEditor, ProofHistory, ProofVersions, unsavedProof } from "./proof.tsx";
import { SavedJournal } from "./journal.tsx";
import { quizLeftMs } from "./quiz.tsx";
import { sessionCutoffMs, sessionTimeUp } from "./session.tsx";

const norm = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, "").replace(/\$/g, "");

const RUBRIC = ["10: complete and correct", "9: complete, with a small slip", "8: complete, with a small gap anyone could fill", "2: real progress, but a real gap", "1: some progress", "0: nothing of value"];
const CHECKLIST = ["Every case or step is justified", "The claim I proved is the claim asked", "A stranger could follow it"];

const MISS_LABEL: Record<MissType, string> = {
  knowledge: "I did not know the idea",
  recognition: "I knew it but did not see it applied",
  execution: "I had the idea but slipped in the work",
  triage: "I spent the time on the wrong part",
};

/** Where an attempt returns to: its lesson, quiz or session, the journal after a solve, otherwise Today. */
function afterFinish(a: AttemptRecord, outcome: string, from: string | null): string {
  if (from) return from;
  if (a.activity === "quiz" && a.packetId) return `quiz/${a.packetId}`;
  if (a.mode === "session" && a.packetId) return `session/${a.packetId}`;
  if (a.mode === "placement") return "today";
  return outcome === "solved" || outcome === "partial" ? `journal/${a.id}` : "today";
}

function Finish({ a, p, grade, stuck, answerOk, locked, onDone }: { a: AttemptRecord; p: Problem; grade: number | null; stuck: string; answerOk: boolean; locked: () => boolean; onDone: (outcome: string) => void }) {
  const m = model.value!;
  const [picked, setOutcome] = useState<"solved" | "partial" | "read-solution" | "parked">("solved");
  // For a written proof the grade sets the outcome: 8 or more is solved, 0 to 2 is partial.
  const outcome = p.kind === "proof" && (picked === "solved" || picked === "partial") ? (grade !== null && grade >= PROOF_SOLVE_GRADE ? "solved" : "partial") : picked;
  const [miss, setMiss] = useState<MissType | "">("");
  const [checks, setChecks] = useState([false, false, false]);
  const mins = workingMinutes(a, clock.now().getTime());
  const canRead = canOpenSolution(p.level, mins, stuck).allowed;
  const needsGrade = p.kind === "proof" && (outcome === "solved" || outcome === "partial");
  // A graded proof's grade sets its outcome, so what went wrong is asked only once a grade under the solve line is chosen, and never on an exam paper, which scores the grade alone.
  const gradedProof = p.kind === "proof" && (picked === "solved" || picked === "partial");
  const needsMiss = outcome !== "solved" && outcome !== "parked" && !(gradedProof && (grade === null || a.mode === "exam"));
  const blocked =
    (needsGrade && grade === null) ||
    (outcome === "solved" && p.kind === "answer" && !!p.answer && !answerOk) ||
    (outcome === "read-solution" && !canRead) ||
    (needsMiss && miss === "");
  const submit = async (): Promise<void> => {
    if (locked()) return;
    const stuckOn = stuck.trim();
    // Typed proof text not yet saved as a version is saved with the finish, so no draft is lost.
    const pending = p.kind === "proof" ? pendingProofEvent(a.id) : undefined;
    const saved = await act([
      ...(pending ? [pending] : []),
      makeEvent("attempt.finished", {
        attemptId: a.id,
        outcome,
        minutes: Math.round(workingMinutes(a, clock.now().getTime()) * 100) / 100,
        ...(needsGrade && grade !== null ? { selfGrade: grade } : {}),
        ...(miss !== "" && outcome !== "solved" ? { missType: miss } : {}),
        ...(stuckOn ? { stuckOn } : {}),
      }),
    ]);
    if (saved) {
      if (p.kind === "proof" && needsGrade) reviewInBackground([a.id]);
      onDone(outcome);
    }
  };
  return (
    <section class="panel finish" aria-labelledby="fin-h">
      <h3 id="fin-h">Finish</h3>
      <p class="muted">Techniques this problem uses: {p.techniques.length ? p.techniques.map((t) => techName(m.loaded.state, t)).join(", ") : "none tagged"}.</p>
      <fieldset>
        <legend>How did it go?</legend>
        {(
          [
            ...(p.kind === "proof" ? ([["solved", "I wrote the proof and graded it"]] as const) : ([["solved", "I solved it"], ["partial", "I made partial progress"]] as const)),
            ["read-solution", "I read the solution"],
            ["parked", "Park it for a week"],
          ] as const
        ).map(([v, label]) => (
          <label key={v} class="choice">
            <input type="radio" name="outcome" checked={(p.kind === "proof" && v === "solved" ? picked === "solved" || picked === "partial" : picked === v)} onChange={() => setOutcome(v)} /> {label}
          </label>
        ))}
      </fieldset>
      {outcome === "read-solution" && !canRead ? <p class="notice">The solution opens after {solutionUnlockMinutes(p.level)} working minutes and one line naming where you are stuck.</p> : null}
      {needsGrade ? (
        <div>
          <p class="eyebrow">Self-grade {grade === null ? "(choose a grade above)" : `${grade} of 10`}</p>
          <ul class="checklist">
            {CHECKLIST.map((c, i) => (
              <li key={c}>
                <label><input type="checkbox" checked={checks[i]} onChange={() => setChecks(checks.map((x, j) => (j === i ? !x : x)))} /> {c}</label>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {needsMiss ? (
        <label>
          What kind of miss was it?
          <select value={miss} onChange={(e) => setMiss((e.target as HTMLSelectElement).value as MissType | "")}>
            <option value="">Choose</option>
            {MISS_TYPES.map((t) => <option key={t} value={t}>{MISS_LABEL[t]}</option>)}
          </select>
        </label>
      ) : null}
      <Button onClick={submit} disabled={blocked}>Finish attempt</Button>
      {blocked && outcome === "solved" && p.kind === "answer" && p.answer ? <p class="muted">Check your answer first, or choose partial progress.</p> : null}
    </section>
  );
}

/** A triage packet's time on one of its problems: work finished after the planned minutes still counts as practice, not as the packet. */
function TimedBanner({ state, packetId, now }: { state: State; packetId: string; now: number }) {
  const rec = state.packets[packetId] as { startedAt: string; problemIds: string[] };
  const planned = rec.problemIds.reduce((n, pid) => n + problemMinutes(state.catalog[pid]?.level ?? 1), 0);
  const left = planned - (now - Date.parse(rec.startedAt)) / 60_000;
  return <p class="notice" role="status">Triage packet: {left > 0 ? `${minutesText(left)} of ${planned} planned minutes left.` : "the planned time is spent. Finishing now counts as practice, not as part of the packet."}</p>;
}

/**
 * An exam problem's solution opens only once the exam packet holding it is finished. A sitting still open on the same problem wins over an earlier
 * finished one, because the retake picker reuses a paper after every paper of its hat has been taken.
 */
export function examPaperFinished(state: State, p: Problem): boolean {
  if (!p.exam) return true;
  const sittings = Object.values(state.packets).filter((k) => k.kind === "exam" && k.problemIds.includes(p.id));
  return sittings.length > 0 && sittings.every((k) => k.finishedAt !== undefined);
}

function SolutionLinks({ p }: { p: Problem }) {
  return <><SafeLink url={p.solutionUrl ?? ""}>Open the solution</SafeLink>{p.solutionArchiveUrl ? <> (<SafeLink url={p.solutionArchiveUrl}>Web Archive copy</SafeLink>)</> : null}</>;
}

export function ProblemScreen({ attemptId, from }: { attemptId: string; from: string | null }) {
  const m = model.value;
  const now = useNow(1000);
  const [answer, setAnswer] = useState("");
  const [checked, setChecked] = useState<"ok" | "no" | undefined>();
  const [stuck, setStuck] = useState("");
  const [grade, setGrade] = useState<number | null>(null);
  const a = m?.loaded.state.attempts[attemptId];
  const p = a && m?.loaded.state.catalog[a.problemId];
  const paused = !!a && a.workStartedMs === null && !a.finishedAt;
  const timedId = a && m ? timedPacketOf(m.loaded.state, a) : undefined;

  const readOnly = !!a && !!p && !!m && a.mode !== "exam" && unavailable(m.loaded.state, p.id);

  // The same rule the visible controls follow: a quiz or a session gives no hints, and a problem with none written has none to reveal.
  const noHints = !!a && (a.activity === "quiz" || a.mode === "session");
  // Read from the current log and clock when an action runs, not from the last render, so a screen left open past a deadline takes no late work.
  const lockedNow = (): boolean => {
    const st = model.value?.loaded.state;
    const cur = st?.attempts[attemptId];
    if (!st || !cur || cur.finishedAt) return false;
    const at = clock.now().getTime();
    if (cur.activity === "quiz") return !!st.packets[cur.packetId ?? ""]?.finishedAt || quizLeftMs(st, cur.packetId ?? "", at) === 0;
    return cur.mode === "session" && sessionTimeUp(st, cur, at);
  };
  const hint = async (level: 1 | 2 | 3): Promise<void> => {
    if (readOnly || !a || a.finishedAt || a.hints !== level - 1 || !p || noHints || !p.hints?.[level - 1]) return;
    if (!canRevealHint(p.level, workingMinutes(a, clock.now().getTime()))) return;
    await act([makeEvent("hint.revealed", { attemptId: a.id, level })]);
  };
  const idea = async (): Promise<void> => {
    if (!readOnly && a && !a.finishedAt && a.firstIdeaMinutes === undefined && !lockedNow()) await act([makeEvent("idea.marked", { attemptId: a.id })]);
  };
  const toggle = async (): Promise<void> => {
    if (readOnly || !a || a.finishedAt) return;
    const evs = [];
    const locked = lockedNow();
    if (locked && paused) return;
    // A pause after the cutoff is stamped at the cutoff, so replay never credits the minutes past it.
    const at = locked && a.mode === "session" ? { at: localIso(new Date(sessionCutoffMs(model.value!.loaded.state, a))) } : {};
    if (paused && a.mode === "session") {
      // A session packet has one clock: resuming here pauses the problem that was running.
      for (const o of Object.values(model.value!.loaded.state.attempts)) if (o.id !== a.id && o.packetId === a.packetId && o.mode === "session" && !o.finishedAt && o.workStartedMs !== null) evs.push(makeEvent("attempt.paused", { attemptId: o.id }));
    }
    await act([...evs, makeEvent(paused ? "attempt.resumed" : "attempt.paused", { attemptId: a.id, ...at })]);
  };
  useEffect(() => {
    const on = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "i") void idea();
      else if (e.key === "h" && a) void hint(Math.min(3, a.hints + 1) as 1 | 2 | 3);
      else if (e.key === " ") {
        e.preventDefault();
        void toggle();
      }
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  });
  if (!m) return null;
  if (!a || !p) return <section class="panel"><p>This attempt is not in your log.</p><Link to="today">Back to Today</Link></section>;

  // A problem that has left practice (a retired stub, or a question now held for an exam paper) keeps its saved attempt as a record only:
  // no source, checker, hint or solution link opens, and nothing new can be recorded.
  if (a.mode !== "exam" && unavailable(m.loaded.state, p.id)) {
    const saved = m.extras.drafts[a.id] ?? [];
    const journal = m.extras.journals[a.id];
    return (
      <>
        <section class="panel">
          <h2>{p.label}</h2>
          <p>This problem has left practice, so it can no longer be worked. Your saved attempt stays in your log{a.finishedAt ? `: ${outcomeLabel(a, p)}${a.minutes !== undefined ? `, ${a.minutes.toFixed(0)} min` : ""}` : ""}.</p>
          <div class="row">
            <Link to="today">Back to Today</Link>
          </div>
        </section>
        <ProofVersions drafts={saved} kept={unsavedProof(a.id)} />
        {journal ? <SavedJournal fields={journal} /> : null}
      </>
    );
  }

  // A session problem's clock stops at the packet's cutoff, as replay credits it.
  const mins = workingMinutes(a, a.mode === "session" && !a.finishedAt ? Math.min(now, sessionCutoffMs(m.loaded.state, a)) : now);
  const packet = a.packetId ? m.loaded.state.packets[a.packetId] : undefined;
  // Hints and the solution open once the attempt is graded; a quiz's wait for the whole quiz to be finished.
  const feedbackOpen = !!a.finishedAt && (a.activity !== "quiz" || !!packet?.finishedAt);
  const quizLeft = a.activity === "quiz" && packet && !packet.finishedAt ? quizLeftMs(m.loaded.state, a.packetId ?? "", now) : undefined;
  // Past the limit, or once the quiz is finished, no new answer or proof work counts; the quiz's own Finish records unfinished work as missed.
  const quizClosed = a.activity === "quiz" && !a.finishedAt && (!!packet?.finishedAt || quizLeft === 0);
  const sessionClosed = a.mode === "session" && !a.finishedAt && sessionTimeUp(m.loaded.state, a, now);
  const closedView = quizClosed || sessionClosed;
  const solution = canOpenSolution(p.level, mins, stuck);
  // A paper's solutions give away its other problems, so they stay shut on every route until the whole paper is finished.
  const solutionUrl = examPaperFinished(m.loaded.state, p) ? p.solutionUrl : undefined;
  const layout = prefs.value.problemLayout;
  const unlock = hintUnlockMinutes(p.level);
  const finished = !!a.finishedAt;

  const side = (
    <aside class="side">
      <div class="panel clock">
        {prefs.value.clock === "min" ? <div class="big" aria-label="Working time">{minutesText(mins)}</div> : <div class="big muted">Clock hidden</div>}
        <p class="muted">{paused ? "Paused" : finished ? "Finished" : "Working time; the clock keeps running when hidden."}</p>
        {!finished ? (
          <div class="row">
            <Button kind="ghost" onClick={toggle} disabled={closedView && paused}>{paused ? "Resume" : "Pause"} <kbd>space</kbd></Button>
            <Button kind="ghost" onClick={idea} disabled={a.firstIdeaMinutes !== undefined || closedView}>{a.firstIdeaMinutes !== undefined ? `First idea at ${a.firstIdeaMinutes.toFixed(0)} min` : "Mark first idea"} <kbd>i</kbd></Button>
          </div>
        ) : null}
        <Button kind="ghost" onClick={() => setPref("clock", prefs.value.clock === "min" ? "hidden" : "min")}>{prefs.value.clock === "min" ? "Hide clock" : "Show clock"}</Button>
      </div>
      {quizLeft !== undefined ? <div class="panel"><p class="clock-line" aria-label="Quiz time left">{quizLeft > 0 ? `Quiz time left: ${minutesText(quizLeft / 60_000)}` : "Quiz time is up. Nothing more can be added to this problem; go back and finish the quiz. Unfinished problems count as missed, with nothing taken away."}</p></div> : null}
      {!noHints || feedbackOpen ? (
        <div class="panel">
          <span class="eyebrow">Hints open after {unlock} working minutes</span>
          {p.hints ? (
            <ol class="hints">
              {([1, 2, 3] as const).map((l) => {
                const open = a.hints >= l || (feedbackOpen && !!p.hints?.[l - 1]);
                const ready = !finished && a.hints === l - 1 && canRevealHint(p.level, mins);
                return (
                  <li key={l}>
                    {open ? <><b>H{l}</b> <Md text={p.hints?.[l - 1] ?? ""} /></> : <Button kind="ghost" disabled={!ready} onClick={() => hint(l)}>{`H${l}`}{ready ? "" : a.hints === l - 1 ? ` in ${Math.max(0, Math.ceil(unlock - mins))} min` : ""}</Button>}
                  </li>
                );
              })}
            </ol>
          ) : <p class="muted">No hints are written for this problem yet.</p>}
          {feedbackOpen && solutionUrl ? <p><SolutionLinks p={p} /></p> : null}
          {!finished && solutionUrl ? (
            <div>
              <label>
                Where are you stuck? One line.
                <input value={stuck} onInput={(e) => setStuck((e.target as HTMLInputElement).value)} />
              </label>
              {solution.allowed ? <SolutionLinks p={p} /> : <p class="muted">The solution opens after {solutionUnlockMinutes(p.level)} working minutes and a line saying where you are stuck.</p>}
            </div>
          ) : null}
        </div>
      ) : <div class="panel"><p class="muted">No hints in a {a.activity === "quiz" ? "quiz" : "session"}.</p></div>}
    </aside>
  );

  return (
    <div class={`grid ${layout === "side" ? "two" : "one"} problem-${layout}`}>
      <div>
        <div class="row between">
          <div>
            <span class="eyebrow">{levelWord(p.level)} · {p.tracks.map((t) => TRACK_NAME[t]).join(", ")}</span>
            <h2>{p.label}</h2>
          </div>
          <Button kind="ghost" onClick={() => setPref("problemLayout", layout === "side" ? "focus" : "side")}>{layout === "side" ? "Focus layout" : "Side layout"}</Button>
        </div>
        {timedId && m.loaded.state.packets[timedId] && !m.loaded.state.packets[timedId]?.finishedAt ? <TimedBanner state={m.loaded.state} packetId={timedId} now={now} /> : null}
        <section class="panel statement" aria-label="Problem statement">
          {p.source === "retired" ? (
            <p>This problem was removed from the course. Your attempt and its credit are kept; it has no source to open.</p>
          ) : (
            <p>
              The statement is not stored here. Open it at its source: <SafeLink url={p.where}>{p.label}</SafeLink>.
              {p.officialUrl ? <> If that archive does not open, use a second copy of the statements: <SafeLink url={p.officialUrl}>{p.label} (second copy)</SafeLink>.</> : null}
              {p.archiveUrl ? <> A Web Archive copy of the same PDF: <SafeLink url={p.archiveUrl}>{p.label} (Web Archive copy)</SafeLink>.</> : null}
            </p>
          )}
        </section>
        {p.kind === "answer" && !finished && !closedView ? (
          <form class="row" onSubmit={(e) => { e.preventDefault(); if (lockedNow()) return; setChecked(p.answer ? ([p.answer, ...(p.alsoAccepted ?? [])].some((a) => norm(answer) === norm(a)) ? "ok" : "no") : undefined); }}>
            <label>Answer <input value={answer} onInput={(e) => { setAnswer((e.target as HTMLInputElement).value); setChecked(undefined); }} /></label>
            <Button type="submit" kind="ghost">Check</Button>
            {checked === "ok" ? <span class="ok" role="status">Correct.</span> : checked === "no" ? <span class="muted" role="status">Not yet. Nothing is recorded for a wrong answer.</span> : null}
          </form>
        ) : null}
        {p.kind === "proof" && !finished && !closedView ? (
          <>
            <ProofEditor attemptId={a.id} problem={p} assessment={a.activity === "quiz"} closed={lockedNow} />
            <section class="panel" aria-label="Self-grade">
              <span class="eyebrow">Self-grade on the Putnam scale</span>
              <div class="row">
                {PROOF_GRADES.map((i) => <button key={i} type="button" class={`chip ${grade === i ? "on" : ""}`} aria-pressed={grade === i} onClick={() => setGrade(i)}>{i}</button>)}
              </div>
              <ul class="muted">{RUBRIC.map((r) => <li key={r}>{r}</li>)}</ul>
            </section>
          </>
        ) : null}
        {finished && p.kind === "proof" ? <ReviewPanel attemptId={a.id} /> : null}
        {finished && p.kind === "proof" ? <ProofHistory attemptId={a.id} assessment={a.activity === "quiz"} /> : null}
        {!finished && a.mode === "session" ? (
          <section class="panel"><p>This problem is graded with its packet, at the end of the 90 minutes.</p><Link to={`session/${a.packetId ?? ""}`} kind="primary">Back to the session</Link></section>
        ) : quizClosed ? (
          <section class="panel"><p>This quiz is closed for new work.</p><Link to={`quiz/${a.packetId ?? ""}`} kind="primary">Back to the quiz</Link></section>
        ) : !finished ? (
          <Finish a={a} p={p} grade={grade} stuck={stuck} answerOk={checked === "ok"} locked={lockedNow} onDone={(o) => go(afterFinish(a, o, from))} />
        ) : (
          <section class="panel">
            <h3>Finished: {outcomeLabel(a, p)}</h3>
            <p>{a.minutes?.toFixed(1)} working minutes{a.score !== undefined ? ` · score ${a.score.toFixed(2)}` : ""}.</p>
            {a.activity === "quiz" && !feedbackOpen ? <p class="muted">Hints and the solution open when the quiz is finished.</p> : null}
            <div class="row"><Link to={`journal/${a.id}`} kind="primary">Journal</Link><Link to="today">Today</Link></div>
          </section>
        )}
      </div>
      {side}
    </div>
  );
}
