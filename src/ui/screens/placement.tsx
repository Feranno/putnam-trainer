import { useState } from "preact/hooks";
import { signal } from "@preact/signals";
import type { Problem } from "../../content.ts";
import { isSolve } from "../../replay.ts";
import { UNLOCK_SCORE } from "../../rules.ts";
import { nextPlacementProblem, placementReport } from "../../placement.ts";
import { offerable, unavailable } from "../../skills.ts";
import type { State } from "../../state.ts";
import { startAttempt, openAttemptFor } from "../actions.ts";
import { Button, levelWord, Tex, techName, TRACK_NAME } from "../common.tsx";
import { DRILLS, sameMath } from "../latex.ts";
import { act, makeEvent, model } from "../model.ts";

export const placementSkipped = signal(typeof localStorage !== "undefined" && localStorage.getItem("putnam.placementSkipped") === "1");
export const skipPlacement = (): void => {
  localStorage.setItem("putnam.placementSkipped", "1");
  placementSkipped.value = true;
};

/** The content's checked placement set when it has one; otherwise two problems per track, the lowest level and the highest up to 3, so the result can place you at L1, L2 or L3. */
export function pickPlacement(state: State): string[] {
  const checked = state.content.roadmap.placement.filter((id) => offerable(state.catalog[id]));
  if (checked.length > 0) return checked;
  const out: string[] = [];
  for (const track of Object.keys(state.ratings)) {
    const pool = Object.values(state.catalog)
      .filter((p) => p.tracks[0] === track && offerable(p) && !state.byProblem[p.id]?.length && p.level <= 3)
      .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "answer" ? -1 : 1) || a.level - b.level || a.rating - b.rating);
    const lo = pool[0];
    const hi = [...pool].reverse().find((p) => p.level > (lo?.level ?? 0) && p.kind === "answer") ?? [...pool].reverse().find((p) => p !== lo);
    for (const p of [lo, hi]) if (p && !out.includes(p.id)) out.push(p.id);
  }
  return out;
}

const CHECK_DRILLS = DRILLS.slice(0, 4);

/** How many of the four expressions have been answered, read from the log so leaving and returning never repeats one. */
export const checkAnswered = (diagnosed: Set<string>): number => CHECK_DRILLS.filter((d) => diagnosed.has(d.id)).length;

/** The first four drills' first targets: a notation check that tells the editor which snippets to hide. */
function NotationCheck({ answered, onSkip }: { answered: number; onSkip: () => void }) {
  const cur = CHECK_DRILLS[answered];
  const [val, setVal] = useState("");
  if (!cur) return null;
  const target = cur.targets[0] as { tex: string };
  const answer = async (correct: boolean): Promise<void> => {
    await act([makeEvent("latex.drilled", { drillId: cur.id, correct, diagnostic: true })]);
    setVal("");
  };
  return (
    <div class="panel">
      <span class="eyebrow">Notation check {answered + 1} of {CHECK_DRILLS.length}</span>
      <p>Type the LaTeX for this expression. Notation you know is skipped later in the proof editor.</p>
      <div class="target"><Tex tex={target.tex} display /></div>
      <input aria-label="LaTeX for the expression" value={val} onInput={(e) => setVal((e.target as HTMLInputElement).value)} />
      <div class="preview"><Tex tex={val} /></div>
      <div class="row">
        <Button onClick={() => answer(sameMath(target.tex, val))}>{answered + 1 >= CHECK_DRILLS.length ? "Finish the check" : "Next"}</Button>
        <Button kind="ghost" onClick={() => answer(false)}>I don't know this</Button>
        <Button kind="ghost" onClick={onSkip}>Skip the check</Button>
      </div>
    </div>
  );
}

export function Placement() {
  const m = model.value;
  const [skipped, setSkipped] = useState(false);
  if (!m) return null;
  const state = m.loaded.state;
  const pl = state.placement;
  if (!pl.packetId) {
    const ids = pickPlacement(state);
    return (
      <section class="panel placement" aria-labelledby="pl-h">
        <span class="eyebrow">First run</span>
        <h2 id="pl-h">Placement: where do you start?</h2>
        <p>{ids.length} problems across the tracks set your starting level on each. A solve marks its techniques as known; a miss probes the technique underneath. Nothing is taken away from you for a miss.</p>
        <div class="row">
          <Button disabled={ids.length === 0} onClick={() => act([makeEvent("packet.started", { packetId: "placement-1", kind: "placement", problemIds: ids })])}>Start placement</Button>
          <Button kind="ghost" onClick={skipPlacement}>Skip for now</Button>
        </div>
        {ids.length === 0 ? <p class="muted">The content has no problems at levels 1 to 3 to place you with.</p> : null}
      </section>
    );
  }
  const probe = nextPlacementProblem(state);
  const entries: { p: Problem; probe: boolean }[] = [...pl.problemIds, ...pl.probeIds].flatMap((id, i) => (state.catalog[id] && (pl.results.some((r) => r.problemId === id) || !unavailable(state, id)) ? [{ p: state.catalog[id] as Problem, probe: i >= pl.problemIds.length }] : []));
  if (probe && !unavailable(state, probe.id) && !entries.some((e) => e.p.id === probe.id)) entries.push({ p: probe, probe: true });
  const resultOf = (id: string) => pl.results.find((r) => r.problemId === id);
  const pending = entries.filter((e) => !resultOf(e.p.id));
  const report = placementReport(state);
  // The notation check comes before finishing, whether the packet is complete or ended early.
  const answered = checkAnswered(new Set(m.extras.drills.filter((d) => d.diagnostic).map((d) => d.drillId)));
  const checkOpen = !skipped && answered < CHECK_DRILLS.length && (pending.length === 0 || pl.results.length > 0);
  const finish = async (): Promise<void> => void (await act([makeEvent("packet.finished", { packetId: pl.packetId })]));
  return (
    <section class="panel placement" aria-labelledby="pl-h">
      <span class="eyebrow">Placement in progress</span>
      <h2 id="pl-h">Placement: {entries.length - pending.length} of {entries.length} done</h2>
      <ul class="list">
        {entries.map(({ p, probe: isProbe }) => {
          const r = resultOf(p.id);
          const at = r?.attemptId ? state.attempts[r.attemptId] : undefined;
          // The kernel credits a start level only for a solve scoring 0.6 or more; anything else is shown as it was counted.
          const credited = !!r && !!at && isSolve(at, p) && (r.score ?? 0) >= UNLOCK_SCORE;
          return (
            <li key={p.id} class="row between">
              <span>
                {p.label} <small class="muted">{levelWord(p.level)} · {TRACK_NAME[p.tracks[0] ?? ""]}{isProbe ? " · probes a prerequisite" : ""}</small>
              </span>
              {r ? <span class={credited ? "ok" : "muted"}>{credited ? "Solved" : (r.score ?? 0) >= UNLOCK_SCORE ? "Partial: no level credited" : "Missed"}</span> : <Button onClick={() => startAttempt(state, p.id, "placement")}>{openAttemptFor(state, p.id, "placement") ? "Continue" : "Start"}</Button>}
            </li>
          );
        })}
      </ul>
      {checkOpen ? <NotationCheck answered={answered} onSkip={() => setSkipped(true)} /> : null}
      {!checkOpen && (pending.length === 0 || pl.results.length > 0) ? (
        <div class="row">
          <Button onClick={finish}>{pending.length === 0 ? "Finish placement" : "Finish placement now"}</Button>
          {pending.length > 0 ? <small class="muted">Problems you leave out do not count either way.</small> : null}
        </div>
      ) : null}
      {report.mastered.length + report.gaps.length + report.ready.length > 0 ? (
        <p class="muted">So far: {report.mastered.length} techniques mastered, {report.ready.length} ready, {report.gaps.length} gaps ({report.gaps.slice(0, 3).map((g) => techName(state, g)).join(", ")}).</p>
      ) : null}
    </section>
  );
}

export function PlacementReport() {
  const m = model.value;
  if (!m) return null;
  const state = m.loaded.state;
  const r = placementReport(state);
  const names = (ids: string[]) => (ids.length ? ids.map((i) => techName(state, i)).join(", ") : "none");
  return (
    <section class="panel" aria-labelledby="plr-h">
      <h2 id="plr-h">Placement result</h2>
      <p>Starting nodes: {Object.entries(state.placement.startNodes).map(([t, l]) => `${TRACK_NAME[t]} L${l}`).join(" · ")}.</p>
      <dl class="facts">
        <dt>Mastered</dt><dd>{names(r.mastered)}</dd>
        <dt>Ready</dt><dd>{names(r.ready)}</dd>
        <dt>Gaps</dt><dd>{names(r.gaps)}</dd>
      </dl>
    </section>
  );
}
