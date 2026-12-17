import { TRACKS, type Track } from "../../rules.ts";
import type { State } from "../../state.ts";
import { xpOf } from "../../xp.ts";
import { Link, TRACK_NAME } from "../common.tsx";
import { model } from "../model.ts";
import { masteredByWeek, medianOf, transferByWeek, weekOf } from "../progressData.ts";

const f1 = (x: number | null): string => (x === null ? "—" : x.toFixed(1));

function RatingChart({ state, track }: { state: State; track: Track }) {
  const pts = state.ratingHistory.filter((r) => r.track === track);
  const next = state.nodes.filter((n) => n.track === track && n.status !== "absent" && n.status !== "passed").sort((a, b) => a.level - b.level)[0];
  const ys = [...pts.map((p) => p.rating), state.ratings[track].rating, ...(next ? [next.threshold] : [])];
  const lo = Math.min(...ys) - 40;
  const hi = Math.max(...ys) + 40;
  const W = 300;
  const H = 110;
  const y = (v: number): number => H - ((v - lo) / (hi - lo)) * H;
  const x = (i: number): number => (pts.length <= 1 ? W / 2 : (i / (pts.length - 1)) * W);
  return (
    <figure class="chart">
      <figcaption>{TRACK_NAME[track]} · {Math.round(state.ratings[track].rating)}{next ? ` · next threshold ${next.threshold} (L${next.level})` : ""}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`${TRACK_NAME[track]} rating history`}>
        {next ? <line class="threshold" x1={0} x2={W} y1={y(next.threshold)} y2={y(next.threshold)} stroke-dasharray="5 4" /> : null}
        {pts.length > 0 ? <polyline class="line" points={pts.map((p, i) => `${x(i)},${y(p.rating)}`).join(" ")} fill="none" /> : null}
        {pts.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.rating)} r={2.5} />)}
      </svg>
    </figure>
  );
}

export function ProgressScreen() {
  const m = model.value;
  if (!m) return null;
  const state = m.loaded.state;
  const xp = xpOf(state);
  const transfer = transferByWeek(state, m.today);
  const mastered = masteredByWeek(state, m.today);
  const comps = state.resolveComparisons;
  const maxXp = Math.max(xp.goal, ...xp.weeks.map((w) => w.xp), 1);
  const cards = Object.values(state.skills).map((s) => (s.cardId ? state.cards[s.cardId]?.fsrs.stability : undefined)).filter((x): x is number => x !== undefined);
  const stable = cards.length ? cards.reduce((a, b) => a + b, 0) / cards.length : null;
  const worked = Object.keys(state.byProblem).length;
  return (
    <div>
      <section class="panel">
        <h2>Transfer on problems you had not seen</h2>
        <p class="muted">Each row is one week, on first attempts only. A re-solve never counts here, so this shows whether practice carries to new problems.</p>
        {transfer.length === 0 ? <p class="muted">It fills in after your first finished problems.</p> : (
          <table>
            <thead><tr><th>Week</th><th>New problems finished</th><th>Solved</th><th>Hardest level solved</th><th>Hints per solve</th><th>Median proof grade</th></tr></thead>
            <tbody>{transfer.map((t) => <tr key={t.week}><td>{t.week}</td><td>{t.attempted}</td><td>{t.solved}</td><td>{t.hardest ? `L${t.hardest}` : "—"}</td><td>{f1(t.hintsPerSolve)}</td><td>{f1(t.medianGrade)}</td></tr>)}</tbody>
          </table>
        )}
      </section>
      <section class="panel">
        <h2>Techniques mastered by week</h2>
        {mastered.length === 0 ? <p class="muted">It fills in when your first technique is mastered.</p> : (
          <table>
            <thead><tr><th>Week</th><th>Mastered by the end of it</th></tr></thead>
            <tbody>{mastered.map((w) => <tr key={w.week}><td>{w.week}</td><td>{w.mastered}</td></tr>)}</tbody>
          </table>
        )}
      </section>
      <section class="panel">
        <h2>Counts</h2>
        <dl class="facts">
          <dt>Problems worked</dt><dd>{worked}</dd>
          <dt>Tricks in your book</dt><dd>{state.tricks.length}</dd>
          <dt>Putnam problems tried</dt><dd>{state.putnam.tried.length} ({state.putnam.solved.length} solved)</dd>
          <dt>Techniques mastered</dt><dd>{mastered[mastered.length - 1]?.mastered ?? 0} of {state.content.techniques.length}{stable !== null ? ` · average memory stability ${stable.toFixed(1)} days` : ""}</dd>
        </dl>
      </section>
      <section class="panel">
        <h2>XP per week against your goal of {xp.goal}</h2>
        {xp.weeks.length === 0 ? <p class="muted">No XP yet.</p> : (
          <ol class="bars" aria-label="XP per week">
            {xp.weeks.map((w) => <li key={w.week}><span class="bar-track"><span class="bar-fill" style={{ width: `${(w.xp / maxXp) * 100}%` }} /><span class="goal-mark" style={{ left: `${(xp.goal / maxXp) * 100}%` }} /></span><span>Week {w.week}: {Math.round(w.xp)}</span></li>)}
          </ol>
        )}
        <p class="muted">There is no daily goal. Missing a week never removes XP.</p>
      </section>
      <section class="panel">
        <h2>Ratings</h2>
        <div class="charts">{TRACKS.map((t) => <RatingChart key={t} state={state} track={t} />)}</div>
      </section>
      <section class="panel">
        <h2>Then versus now</h2>
        {comps.length === 0 ? <p class="muted">From week 8, re-solve week-1 problems to see how much faster you find the first idea. This is retention, not new problems.</p> : (
          <>
            <p>Median time to first idea: {f1(medianOf(comps.map((c) => c.thenMinutes)))} min then, {f1(medianOf(comps.map((c) => c.nowMinutes)))} min now.</p>
            <table><thead><tr><th>Problem</th><th>First idea then</th><th>First idea now</th></tr></thead><tbody>{comps.map((c) => <tr key={c.problemId}><td>{state.catalog[c.problemId]?.label}</td><td>{c.thenMinutes.toFixed(0)} min</td><td>{c.nowMinutes.toFixed(0)} min</td></tr>)}</tbody></table>
          </>
        )}
      </section>
      <section class="panel">
        <h2>Milestones</h2>
        <ul class="list">{state.milestones.map((x) => <li key={x.id}>{x.achievedAt ? <><b class="ok">Reached</b> in week {weekOf(state, x.achievedAt.slice(0, 10))}: </> : <><span class="muted">{x.have} of {x.need}</span> </>}{x.label}</li>)}</ul>
        <p>The four scenes open from these milestones. <Link to="stages">Stages</Link></p>
      </section>
    </div>
  );
}
