import { Md, techName } from "../common.tsx";
import { model } from "../model.ts";

export function TricksScreen() {
  const m = model.value;
  if (!m) return null;
  const state = m.loaded.state;
  const cards = Object.values(state.cards).sort((a, b) => (a.dueDay < b.dueDay ? -1 : 1));
  return (
    <div class="grid two">
      <section>
        <h2>Tricks you have written down ({state.tricks.length})</h2>
        {state.tricks.length === 0 ? <p class="muted">Your book fills as you save journals: each memory tag becomes a trick with your own explanation.</p> : null}
        <ul class="tasks">
          {[...state.tricks].sort((a, b) => (a.firstAt < b.firstAt ? 1 : -1)).map((t) => (
            <li key={t.tag} class="task">
              <h3>{t.tag}</h3>
              <p><Md text={t.explainIt || "No explanation yet."} /></p>
              {t.keyLemma ? <p class="meta">Key lemma: <Md text={t.keyLemma} /></p> : null}
              <p class="meta">Used {t.count} time{t.count === 1 ? "" : "s"} · first in {state.catalog[t.firstProblemId]?.label ?? t.firstProblemId}</p>
            </li>
          ))}
        </ul>
      </section>
      <aside class="side">
        <div class="panel">
          <span class="eyebrow">Recall cards ({cards.length})</span>
          <ul class="list">
            {cards.map((c) => (
              <li key={c.id}>
                {c.techniqueId ? techName(state, c.techniqueId) : c.prompt} <small class="muted">due {c.dueDay} · {c.reviews} review{c.reviews === 1 ? "" : "s"}</small>
              </li>
            ))}
            {cards.length === 0 ? <li class="muted">Cards appear when you miss a recognition problem or master a technique.</li> : null}
          </ul>
        </div>
      </aside>
    </div>
  );
}
