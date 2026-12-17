import { useState } from "preact/hooks";
import { Button, Link, Tex } from "../common.tsx";
import { DRILL_STREAK, braceNote, drillById, drillReady, DRILLS, nextTarget, normalizedMathml, sameMath, type Drill, type DrillState } from "../latex.ts";
import { act, makeEvent, model } from "../model.ts";
import { go } from "../router.ts";

/** One drill try: a rendered target, the learner types the LaTeX, and an equivalent spelling passes. */
export function DrillPractice({ drillId, onDone }: { drillId: string; onDone?: () => void }) {
  const m = model.value;
  const [val, setVal] = useState("");
  const [result, setResult] = useState<"ok" | "no" | undefined>();
  const drill = drillById(drillId);
  const st = m?.drills[drillId];
  // The round is fixed until Next, so checking an answer never swaps the expression the feedback talks about.
  const roundOf = (s: DrillState): { target: { tex: string; template: string }; mode: "example" | "template" | "whole" } =>
    ({ target: nextTarget(drill as Drill, s), mode: s.tries === 0 ? "example" : s.streak === 0 ? "template" : "whole" });
  const [round, setRound] = useState(() => (drill && st ? roundOf(st) : undefined));
  if (!m || !drill || !st || !round) return null;
  const { target, mode } = round;
  const full = (typed: string): string => (mode === "template" ? target.template.replace("\\square", typed) : typed);
  const note = val.trim() === "" ? undefined : braceNote(val) ?? (() => { const r = normalizedMathml(full(val)); return r.ok ? undefined : r.message; })();
  const check = async (): Promise<void> => {
    const correct = sameMath(target.tex, full(val));
    setResult(correct ? "ok" : "no");
    await act([makeEvent("latex.drilled", { drillId, correct, ...(mode === "example" ? { example: true } : {}) })]);
  };
  return (
    <div class="drill" aria-label={`Drill: ${drill.name}`}>
      <span class="eyebrow">{drill.name} · {st.streak} of {DRILL_STREAK} in a row{st.mastered ? " · mastered" : ""}</span>
      {mode === "example" ? <p>A worked example: this is how it is typed.</p> : mode === "template" ? <p>Fill the blank in the template.</p> : <p>Type the whole expression from its picture.</p>}
      <div class="target" aria-label="Target"><Tex tex={target.tex} display /></div>
      {mode === "example" ? <p><code>{target.tex}</code></p> : null}
      {mode === "template" ? <p class="template"><Tex tex={target.template.replace("\\square", "\\boxed{\\ ?\\ }")} /></p> : null}
      <label>
        {mode === "template" ? "What goes in the blank?" : "Your LaTeX"}
        <input value={val} readOnly={result !== undefined} onInput={(e) => setVal((e.target as HTMLInputElement).value)} />
      </label>
      <div class="preview" aria-live="polite">{val.trim() ? <Tex tex={full(val)} display /> : <span class="muted">Your typing renders here.</span>}</div>
      {note ? <p class="errors" role="alert">{note}</p> : null}
      <div class="row">
        {result === undefined ? <Button onClick={check} disabled={val.trim() === ""}>Check</Button> : (
          <>
            <span class={result === "ok" ? "ok" : "muted"} role="status">{result === "ok" ? "Correct: that renders the same expression." : <>Not the same expression. One way to write it: <code>{target.tex}</code></>}</span>
            <Button onClick={() => { setVal(""); setResult(undefined); setRound(roundOf(model.value?.drills[drillId] ?? st)); onDone?.(); }}>{onDone ? "Done" : "Next"}</Button>
          </>
        )}
      </div>
    </div>
  );
}

export function LatexScreen({ drillId, back }: { drillId: string | null; back: string | null }) {
  const m = model.value;
  const wanted = drillId ? DRILLS.find((d) => d.id === drillId) : undefined;
  // A deep link opens its drill only when the drills it builds on are mastered.
  const [open, setOpen] = useState<string | undefined>(wanted && m && drillReady(wanted, m.drills) ? wanted.id : undefined);
  if (!m) return null;
  return (
    <div>
      <p class="lead">Short drills for the notation a proof needs. Two correct in a row masters a drill; a mastered drill returns on a schedule. The notation never changes your math grade or ratings.</p>
      {back ? <p><Link to={back} kind="primary">Back to your proof</Link></p> : null}
      <ul class="tasks">
        {DRILLS.map((d) => {
          const st = m.drills[d.id]!;
          const ready = drillReady(d, m.drills);
          return (
            <li key={d.id} class="task">
              <div class="row between">
                <div>
                  <h3>{d.name}</h3>
                  <p class="meta">{st.mastered ? `Mastered · next review ${st.due ?? "soon"}` : ready ? `${st.streak} of ${DRILL_STREAK} in a row` : `Needs ${d.needs.map((n) => drillById(n)?.name).join(", ")} first`}</p>
                </div>
                <Button kind="ghost" disabled={!ready} onClick={() => setOpen(open === d.id ? undefined : d.id)}>{open === d.id ? "Close" : "Practise"}</Button>
              </div>
              {open === d.id ? <DrillPractice drillId={d.id} onDone={back && st.mastered ? () => go(back) : undefined} /> : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
