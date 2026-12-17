import { sceneUrl, SCENE } from "../banner.tsx";
import { Button, Link } from "../common.tsx";
import { model } from "../model.ts";
import { prefs, setPref } from "../prefs.ts";
import { currentStage, type Stage } from "../stages.ts";

/** The Today panel: the next scene still locked and what unlocks it, or a note when all four are open. */
export function NextStage({ stages }: { stages: Stage[] }) {
  const next = stages.find((s) => !s.unlocked);
  if (!next) {
    return (
      <div class="panel">
        <span class="eyebrow">Stages</span>
        <h3>All four scenes are open</h3>
        <p>Every milestone is reached. Wear any scene from the Stages screen.</p>
        <Link to="stages">Stages</Link>
      </div>
    );
  }
  return (
    <div class="panel next-stage">
      <span class="eyebrow">Next stage</span>
      <h3>{next.name}</h3>
      <div class="big">{next.have} <span>/ {next.need}</span></div>
      <div class="bar-track" aria-hidden="true"><span class="bar-fill" style={{ width: `${(next.have / next.need) * 100}%` }} /></div>
      <p>{next.detail}</p>
      <p class="muted">Opens at: {next.milestone}.</p>
      <Link to="stages">Stages</Link>
    </div>
  );
}

export function StagesScreen() {
  const m = model.value;
  if (!m) return null;
  const cur = currentStage(m.stages, prefs.value.scene);
  return (
    <div>
      <p class="lead">
        Four scenes mark how far you have come. Each opens from a milestone the trainer already tracks; there is no currency to spend and nothing to lose. The levels and the math stay readable on every scene.
      </p>
      <ul class="stage-grid">
        {m.stages.map((s) => (
          <li key={s.id} class={`stage ${s.unlocked ? "open" : "locked"}`} aria-label={`${s.name}: ${s.unlocked ? "unlocked" : "locked"}`}>
            <img src={sceneUrl(s.id)} alt={s.unlocked ? SCENE[s.id].alt : `${s.name}, locked`} loading="lazy" />
            <div class="stage-body">
              <span class="eyebrow">{s.unlocked ? (cur.id === s.id ? "You are here" : "Unlocked") : "Locked"}</span>
              <h3>{s.name}</h3>
              <p class="muted">{s.milestone}</p>
              <p>{s.detail}</p>
              {s.unlocked ? (
                <Button kind={cur.id === s.id ? "ghost" : "primary"} disabled={cur.id === s.id} onClick={() => setPref("scene", s.id)}>
                  {cur.id === s.id ? "Wearing this scene" : "Wear this scene"}
                </Button>
              ) : (
                <div class="bar-track" aria-label={`${s.have} of ${s.need}`}><span class="bar-fill" style={{ width: `${(s.have / s.need) * 100}%` }} /></div>
              )}
            </div>
          </li>
        ))}
      </ul>
      {prefs.value.scene ? <Button kind="ghost" onClick={() => setPref("scene", null)}>Follow the furthest scene</Button> : null}
    </div>
  );
}
