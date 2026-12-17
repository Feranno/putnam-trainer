import { useEffect, useState } from "preact/hooks";
import type { Problem } from "../../content.ts";
import { Button, Link, Tex } from "../common.tsx";
import { braceNote, drillsForProblem, normalizedMathml } from "../latex.ts";
import { act, makeEvent, model } from "../model.ts";

/** Splits text into plain runs and $...$ or $$...$$ math runs; each math run is checked on its own. */
export function mathRuns(text: string): { math: boolean; text: string; display: boolean; start: number }[] {
  const out: { math: boolean; text: string; display: boolean; start: number }[] = [];
  const re = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ math: false, text: text.slice(last, m.index), display: false, start: last });
    out.push({ math: true, text: (m[1] ?? m[2]) as string, display: m[1] !== undefined, start: m.index });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ math: false, text: text.slice(last), display: false, start: last });
  return out;
}

/** Errors are shown at the command that causes them and never block saving. */
export function mathProblems(text: string): { at: number; tex: string; message: string }[] {
  return mathRuns(text).flatMap((r) => {
    if (!r.math) return [];
    const note = braceNote(r.text);
    const res = normalizedMathml(r.text);
    const message = note ?? (res.ok ? undefined : res.message);
    return message ? [{ at: r.start, tex: r.text, message }] : [];
  });
}

export function ProofEditor({ attemptId, problem, onDraft }: { attemptId: string; problem: Problem; onDraft?: (text: string) => void }) {
  const m = model.value;
  const drafts = m?.extras.drafts[attemptId] ?? [];
  const last = drafts[drafts.length - 1];
  const [text, setText] = useState(last?.markdown ?? "");
  const [savedAt, setSavedAt] = useState<number | undefined>(last?.version);
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => onDraft?.(text), [text]);
  if (!m) return null;
  const todo = drillsForProblem(problem.tracks, m.drills);
  const offer = !dismissed && !last && todo[0] && todo[0].snippets.length > 0 ? todo[0] : undefined;
  const problems = mathProblems(text);
  const insert = (tex: string): void => setText((t) => `${t}${t && !t.endsWith(" ") && !t.endsWith("\n") ? " " : ""}$${tex}$`);
  const save = async (): Promise<void> => {
    const version = (drafts[drafts.length - 1]?.version ?? 0) + 1;
    await act([makeEvent("proof.saved", { attemptId, version, markdown: text })]);
    setSavedAt(version);
  };
  const earlier = last && text !== last.markdown ? last : drafts[drafts.length - 2];
  return (
    <section class="proof" aria-label="Proof editor">
      {offer ? (
        <div class="notice offer">
          Your proof will use notation you have not practised: <b>{offer.name}</b>. A one-minute drill first?
          <span class="row">
            <Link to={`latex?drill=${offer.id}&back=${encodeURIComponent(location.hash.replace(/^#\//, ""))}`} kind="primary">Practise it</Link>
            <Button kind="ghost" onClick={() => setDismissed(true)}>Skip</Button>
          </span>
        </div>
      ) : null}
      <div class="snippets" aria-label="Notation">
        {todo.flatMap((d) => d.snippets).map((s) => <button type="button" key={s.label} class="chip" onClick={() => insert(s.tex)} title={s.tex}>{s.label}</button>)}
        {todo.length === 0 ? <span class="muted">You have mastered the notation this problem uses.</span> : null}
      </div>
      <div class="split">
        <label>
          <span class="eyebrow">Your proof (Markdown, math between dollar signs)</span>
          <textarea value={text} rows={14} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} />
        </label>
        <div>
          <span class="eyebrow">Preview</span>
          <div class="preview-box" aria-live="polite">
            {mathRuns(text).map((r, i) => (r.math ? <Tex key={i} tex={r.text} display={r.display} /> : <span key={i} class="plain">{r.text}</span>))}
          </div>
        </div>
      </div>
      {problems.length > 0 ? (
        <ul class="errors" role="alert">
          {problems.map((p) => <li key={p.at}>At <code>{p.tex.length > 40 ? `${p.tex.slice(0, 40)}…` : p.tex}</code>: {p.message}</li>)}
        </ul>
      ) : null}
      <div class="row">
        <Button onClick={save} disabled={text.trim() === ""}>Save version {(drafts[drafts.length - 1]?.version ?? 0) + 1}</Button>
        <small class="muted">{savedAt ? `Version ${savedAt} saved.` : "Not saved yet."} The notation never affects your grade.</small>
      </div>
      {earlier ? (
        <details>
          <summary>Earlier version {earlier.version}</summary>
          <div class="preview-box">{mathRuns(earlier.markdown).map((r, i) => (r.math ? <Tex key={i} tex={r.text} display={r.display} /> : <span key={i} class="plain">{r.text}</span>))}</div>
        </details>
      ) : null}
    </section>
  );
}
