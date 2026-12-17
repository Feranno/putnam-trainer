import { useState } from "preact/hooks";
import type { RecallCard } from "../../state.ts";
import { problemReached } from "../../skills.ts";
import { startAttempt } from "../actions.ts";
import { Button, Link, levelWord, Md, techName } from "../common.tsx";
import { dayOf } from "../../dates.ts";
import { dueDrills, latexReplay } from "../latex.ts";
import { act, makeEvent, model } from "../model.ts";
import { DrillPractice } from "./latex.tsx";

function Flashcard({ card }: { card: RecallCard }) {
  const [shown, setShown] = useState(false);
  const grade = async (rating: 1 | 2 | 3 | 4): Promise<void> => void (await act([makeEvent("review.graded", { cardId: card.id, rating })]));
  return (
    <li class="task">
      <p class="eyebrow">{card.kind === "technique" ? "Technique recall" : "First-move recall"}</p>
      <h3><Md text={card.prompt} /></h3>
      {shown ? (
        <>
          <p><Md text={card.answer} /></p>
          <div class="row" role="group" aria-label="How well did you recall it?">
            <Button kind="ghost" onClick={() => grade(1)}>Again</Button>
            <Button kind="ghost" onClick={() => grade(2)}>Hard</Button>
            <Button onClick={() => grade(3)}>Good</Button>
            <Button kind="ghost" onClick={() => grade(4)}>Easy</Button>
          </div>
        </>
      ) : (
        <div class="row"><Button onClick={() => setShown(true)}>Reveal answer</Button><small class="muted">Try to recall before you reveal.</small></div>
      )}
    </li>
  );
}

export function ReviewScreen() {
  const m = model.value;
  const [drill, setDrill] = useState<string | undefined>();
  if (!m) return null;
  const state = m.loaded.state;
  const skillItems = m.plan.items.filter((i) => i.kind === "skill-review");
  const recallIds = new Set(m.plan.items.filter((i) => i.kind === "recall").flatMap((i) => i.cardIds ?? []));
  // A technique review with no short problem falls back to its recall card so it is never a dead end.
  const skillCards = skillItems.flatMap((i) => i.techniqueIds ?? []).filter((t) => !state.content.techniques.find((x) => x.id === t)?.ladder.choose.some((p) => state.catalog[p] && problemReached(state, state.catalog[p]))).flatMap((t) => (state.skills[t]?.cardId ? [state.skills[t]!.cardId as string] : []));
  const flash = [...recallIds, ...skillCards].map((id) => state.cards[id]).filter((c): c is RecallCard => !!c).slice(0, 10);
  const resolves = state.resolveQueue.filter((r) => r.dueDay <= m.today);
  const parked = state.parked.filter((p) => p.returnOn <= m.today);
  // The day's drills are fixed from the state at the start of the day, so practising one never brings in another.
  // A drill practised today leaves the list once its round is closed, and nothing takes its place.
  const drills = dueDrills(latexReplay(m.extras.drills.filter((d) => dayOf(d.at) < m.today)), m.today).filter((d) => d.id === drill || !m.extras.drills.some((e) => e.drillId === d.id && !e.example && dayOf(e.at) === m.today));
  const nothing = skillItems.length + flash.length + resolves.length + parked.length + drills.length === 0;
  return (
    <div>
      <p class="lead">Due work comes in this order: technique reviews as short problems, flashcards (at most 10), then re-solves, parked problems and LaTeX drills.</p>
      {nothing ? <p class="panel">Nothing is due. Reviews arrive on a schedule that spaces each technique out as your memory of it grows.</p> : null}
      {skillItems.length > 0 ? (
        <section>
          <h2>Technique reviews</h2>
          <ul class="tasks">
            {skillItems.flatMap((i) => i.techniqueIds ?? []).map((t) => {
              const pid = state.content.techniques.find((x) => x.id === t)?.ladder.choose.find((p) => state.catalog[p] && problemReached(state, state.catalog[p]));
              const p = pid ? state.catalog[pid] : undefined;
              return (
                <li key={t} class="task">
                  <h3>{techName(state, t)}</h3>
                  {p && pid ? <><p class="meta">{p.label} · {levelWord(p.level)}</p><Button onClick={() => startAttempt(state, pid, "review", "review")}>Start review problem</Button></> : <p class="muted">No short problem is written for this technique; its recall card is below.</p>}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      {flash.length > 0 ? <section><h2>Flashcards</h2><ul class="tasks">{flash.map((c) => <Flashcard key={c.id} card={c} />)}</ul></section> : null}
      {resolves.length + parked.length > 0 ? (
        <section>
          <h2>Re-solves and parked problems</h2>
          <ul class="tasks">
            {resolves.map((r) => <li key={r.problemId} class="task row between"><span>Re-solve: {state.catalog[r.problemId]?.label ?? r.problemId} <small class="muted">due {r.dueDay}</small></span><Button onClick={() => startAttempt(state, r.problemId, "resolve")}>Start</Button></li>)}
            {parked.map((r) => <li key={r.problemId} class="task row between"><span>Parked: {state.catalog[r.problemId]?.label ?? r.problemId} <small class="muted">back since {r.returnOn}</small></span><Button onClick={() => startAttempt(state, r.problemId, "learn")}>Start</Button></li>)}
          </ul>
        </section>
      ) : null}
      {drills.length > 0 ? (
        <section>
          <h2>LaTeX drills due</h2>
          <ul class="tasks">
            {drills.map((d) => <li key={d.id} class="task"><div class="row between"><span>{d.name}</span><Button kind="ghost" onClick={() => setDrill(drill === d.id ? undefined : d.id)}>{drill === d.id ? "Close" : "Practise"}</Button></div>{drill === d.id ? <DrillPractice drillId={d.id} onDone={() => setDrill(undefined)} /> : null}</li>)}
          </ul>
          <p class="muted">At most 3 a day. <Link to="latex">All drills</Link></p>
        </section>
      ) : null}
    </div>
  );
}
