import { LESSON_MAX_PROBLEMS, MASTERY_STREAK } from "../../rules.ts";
import { problemReached } from "../../skills.ts";
import { openAttemptFor, startAttempt } from "../actions.ts";
import { Button, Link, Md, SafeLink, techName } from "../common.tsx";
import { model } from "../model.ts";

export function LessonScreen({ techniqueId }: { techniqueId: string }) {
  const m = model.value;
  if (!m) return null;
  const state = m.loaded.state;
  const t = state.content.techniques.find((x) => x.id === techniqueId);
  if (!t) return <section class="panel"><p>No technique called {techniqueId}.</p><Link to="graph">Skill graph</Link></section>;
  const sk = state.skills[t.id];
  const missing = t.prerequisites.filter((q) => state.skills[q]?.status !== "mastered");
  const locked = sk?.status === "locked";
  // A locked technique shows its name and what it needs, and nothing it teaches: no links and no practice.
  const problems = locked ? [] : t.ladder.apply.filter((id) => state.catalog[id] && problemReached(state, state.catalog[id])).slice(0, LESSON_MAX_PROBLEMS);
  const attemptsOn = (id: string) => (state.byProblem[id] ?? []).map((a) => state.attempts[a]);
  const tried = problems.filter((id) => attemptsOn(id).some((a) => a?.finishedAt));
  // An unfinished exercise is continued before the next one is offered.
  const openId = problems.find((id) => openAttemptFor(state, id, "learn", { activity: "lesson" }));
  const next = openId ?? problems.find((id) => !tried.includes(id));
  const lastAttempt = [...state.attemptOrder].reverse().map((id) => state.attempts[id]).find((a) => a && state.catalog[a.problemId]?.techniques.includes(t.id));
  const missed = lastAttempt?.finishedAt && (lastAttempt.score ?? 0) < 0.6;
  return (
    <div class="grid two">
      <div>
        <span class="eyebrow">Lesson · {sk?.status ?? "ready"}</span>
        <h2>{t.name}</h2>
        {locked ? null : (
          <section class="panel">
            <span class="eyebrow">1 · The trigger</span>
            <p><Md text={t.trigger} /></p>
          </section>
        )}
        {locked ? null : (
          <section class="panel">
            <span class="eyebrow">2 · A worked example</span>
            <ul>
              <li>Read: <SafeLink url={t.teach.url}>{t.teach.title}</SafeLink></li>
              <li>Worked example: <SafeLink url={t.example.url}>{t.example.title}</SafeLink></li>
            </ul>
            {t.sources.length > 0 ? <ul>{t.sources.map((s) => <li key={s.title}><SafeLink url={s.url}>{s.title}</SafeLink></li>)}</ul> : null}
          </section>
        )}
        <section class="panel">
          <span class="eyebrow">3 · Practice</span>
          <p>{MASTERY_STREAK} correct in a row masters the technique, with at most {LESSON_MAX_PROBLEMS} problems. You have {sk?.streak ?? 0} in a row after {tried.length} of {problems.length} problems.</p>
          {missing.length > 0 ? <p class="notice">First master {missing.map((q) => techName(state, q)).join(", ")}: this technique builds on {missing.length === 1 ? "it" : "them"}. <Link to={`lesson/${missing[0]}`}>Open that lesson</Link></p> : null}
          {missed && missing.length === 0 && t.prerequisites[0] ? <p class="notice">That one did not go through. A prerequisite may be shaky: <Link to={`lesson/${t.prerequisites[0]}`}>{techName(state, t.prerequisites[0])}</Link>.</p> : null}
          {sk?.status === "mastered" ? <p class="ok">Mastered. It will come back for review on {sk.dueDay ?? "a later day"}.</p> : null}
          {problems.length === 0 ? <p class="muted">No practice problems are listed for this technique yet.</p> : null}
          <ol>
            {problems.map((id) => (
              <li key={id}>{state.catalog[id]?.label} {tried.includes(id) ? <small class="muted">tried</small> : null}</li>
            ))}
          </ol>
          {sk?.status === "locked" && missing.length === 0 ? <p class="notice">This technique is locked: its level opens on the Level map.</p> : null}
          {next && missing.length === 0 && sk?.status !== "mastered" && sk?.status !== "locked" ? <Button onClick={() => startAttempt(state, next, "learn", `lesson/${t.id}`, { activity: "lesson" })}>{openId ? "Continue" : "Start"} practice problem {tried.length + 1}</Button> : null}
        </section>
      </div>
      <aside class="side">
        <div class="panel">
          <span class="eyebrow">What it needs</span>
          <ul class="list">{t.prerequisites.length ? t.prerequisites.map((q) => <li key={q}>{techName(state, q)} <small class="muted">{state.skills[q]?.status}</small></li>) : <li class="muted">Nothing</li>}</ul>
          <span class="eyebrow">What it opens</span>
          <ul class="list">{state.content.techniques.filter((x) => x.prerequisites.includes(t.id)).map((x) => <li key={x.id}>{x.name}</li>)}</ul>
        </div>
      </aside>
    </div>
  );
}
