import { useState } from "preact/hooks";
import type { Problem } from "../../content.ts";
import { Button, Link } from "../common.tsx";
import { Markdown } from "../markdown.tsx";
import { mathRuns } from "../mathRuns.ts";
import { braceNote, drillReady, drillsForProblem, normalizedMathml } from "../latex.ts";
import type { ProofSaved } from "../extras.ts";
import { act, getStore, makeEvent, model, pendingIds, unsaved, type RawEvent } from "../model.ts";

/** Errors are shown at the command that causes them and never block saving. */
export function mathProblems(text: string): { at: number; tex: string; message: string }[] {
  return mathRuns(text).flatMap((r) => {
    if (!r.math) {
      const i = r.text.indexOf("$");
      return i < 0 ? [] : [{ at: r.start + i, tex: "$", message: "This dollar sign has no closing dollar sign, so the math after it is shown as plain text." }];
    }
    const note = braceNote(r.text);
    const res = normalizedMathml(r.text);
    const message = note ?? (res.ok ? undefined : res.message);
    return message ? [{ at: r.start, tex: r.text, message }] : [];
  });
}

/** Per store, so a draft typed against one history is never saved into the other. */
const draftKey = (attemptId: string): string => `putnam.draft.${getStore().kind}.${attemptId}`;
const readDraft = (attemptId: string): string | undefined => localStorage.getItem(draftKey(attemptId)) ?? undefined;

/** Text typed in an attempt's editor and not yet saved as a version; kept in the browser so leaving the screen cannot lose it. */
export function unsavedProof(attemptId: string): string | undefined {
  const m = model.value;
  const text = readDraft(attemptId);
  const last = m?.extras.drafts[attemptId]?.at(-1);
  return text && text.trim() !== "" && text !== last?.markdown ? text : undefined;
}

/** The proof.saved event that keeps text typed and not yet saved; every way of finishing an attempt appends it first. */
export function pendingProofEvent(attemptId: string): RawEvent | undefined {
  const draft = unsavedProof(attemptId);
  if (!draft) return undefined;
  const version = (model.value?.extras.drafts[attemptId]?.at(-1)?.version ?? 0) + 1;
  return makeEvent("proof.saved", { attemptId, version, markdown: draft });
}

/** The last saved proof of the latest earlier attempt on this problem, for a rewrite to compare against. */
function previousProof(attemptId: string, problemId: string) {
  const m = model.value;
  if (!m) return undefined;
  const ids = m.loaded.state.byProblem[problemId] ?? [];
  const at = ids.indexOf(attemptId);
  for (const id of (at < 0 ? ids : ids.slice(0, at)).reverse()) {
    const d = m.extras.drafts[id]?.at(-1);
    if (d) return d;
  }
  return undefined;
}

/** Every saved version of an attempt's proof, newest first; shown on a finished attempt. */
export function ProofHistory({ attemptId, assessment = false }: { attemptId: string; assessment?: boolean }) {
  const m = model.value;
  const drafts = m?.extras.drafts[attemptId] ?? [];
  // Text that never reached the log (for example one too large to store) stays editable here, after the attempt is finished too.
  const problem = m ? m.loaded.state.catalog[m.loaded.state.attempts[attemptId]?.problemId ?? ""] : undefined;
  const unsavedText = unsavedProof(attemptId);
  if (drafts.length === 0 && !unsavedText) return null;
  return (
    <>
      {unsavedText && problem ? <ProofEditor attemptId={attemptId} problem={problem} assessment={assessment} /> : null}
      <ProofVersions drafts={drafts} />
    </>
  );
}

/** Saved versions as a record; `kept` is text still only on this device, shown with no editor. */
export function ProofVersions({ drafts, kept }: { drafts: ProofSaved[]; kept?: string | undefined }) {
  if (drafts.length === 0 && !kept) return null;
  return (
    <section class="panel" aria-label="Saved proof">
      <span class="eyebrow">Your saved proof</span>
      {kept ? (
        <details open>
          <summary>Draft kept on this device, not saved as a version</summary>
          <div class="preview-box"><Markdown text={kept} /></div>
        </details>
      ) : null}
      {[...drafts].reverse().map((d, i) => (
        <details key={d.version} open={i === 0}>
          <summary>Version {d.version}</summary>
          <div class="preview-box"><Markdown text={d.markdown} /></div>
        </details>
      ))}
    </section>
  );
}

/** In a quiz the editor offers no study aids: no notation drill, notation snippets or earlier attempt's proof. `closed` is checked when text changes or is saved, so a stale screen cannot add late work. */
export function ProofEditor({ attemptId, problem, assessment = false, closed }: { attemptId: string; problem: Problem; assessment?: boolean; closed?: () => boolean }) {
  const m = model.value;
  const drafts = m?.extras.drafts[attemptId] ?? [];
  const last = drafts[drafts.length - 1];
  const [text, setTextState] = useState(readDraft(attemptId) ?? last?.markdown ?? "");
  const [savedAt, setSavedAt] = useState<number | undefined>(last?.version);
  const [dismissed, setDismissed] = useState(false);
  if (!m) return null;
  const setText = (t: string | ((x: string) => string)): void => {
    if (closed?.()) return;
    const next = typeof t === "function" ? t(text) : t;
    localStorage.setItem(draftKey(attemptId), next);
    setTextState(next);
  };
  const todo = drillsForProblem(problem.tracks, m.drills);
  const first = todo.find((d) => drillReady(d, m.drills));
  const offer = !assessment && !dismissed && !last && first && first.snippets.length > 0 ? first : undefined;
  const problems = mathProblems(text);
  const insert = (tex: string): void => setText((t) => `${t}${t && !t.endsWith(" ") && !t.endsWith("\n") ? " " : ""}$${tex}$`);
  const save = async (): Promise<void> => {
    if (closed?.()) return;
    const version = (drafts[drafts.length - 1]?.version ?? 0) + 1;
    await act([makeEvent("proof.saved", { attemptId, version, markdown: text })]);
    setSavedAt(version);
  };
  const earlier = last && text !== last.markdown ? last : drafts[drafts.length - 2];
  const previous = assessment ? undefined : previousProof(attemptId, problem.id);
  return (
    <section class="proof" aria-label="Proof editor">
      {offer ? (
        <div class="notice offer">
          Your proof will use notation you have not practised: <b>{offer.name}</b>. A one-minute drill first? Your text stays here while you do.
          <span class="row">
            <Link to={`latex?drill=${offer.id}&back=${encodeURIComponent(location.hash.replace(/^#\//, ""))}`} kind="primary">Practise it</Link>
            <Button kind="ghost" onClick={() => setDismissed(true)}>Skip</Button>
          </span>
        </div>
      ) : null}
      {assessment ? null : (
        <div class="snippets" aria-label="Notation">
          {todo.flatMap((d) => d.snippets).map((s) => <button type="button" key={s.label} class="chip" onClick={() => insert(s.tex)} title={s.tex}>{s.label}</button>)}
          {todo.length === 0 ? <span class="muted">You have mastered the notation this problem uses.</span> : null}
        </div>
      )}
      <div class="split">
        <label>
          <span class="eyebrow">Your proof (Markdown, math between dollar signs)</span>
          <textarea value={text} rows={14} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} />
        </label>
        <div>
          <span class="eyebrow">Preview</span>
          <div class="preview-box" aria-live="polite"><Markdown text={text} /></div>
        </div>
      </div>
      {problems.length > 0 ? (
        <ul class="errors" role="alert">
          {problems.map((p) => <li key={p.at}>At <code>{p.tex.length > 40 ? `${p.tex.slice(0, 40)}…` : p.tex}</code>: {p.message}</li>)}
        </ul>
      ) : null}
      <div class="row">
        <Button onClick={save} disabled={text.trim() === ""}>Save version {(drafts[drafts.length - 1]?.version ?? 0) + 1}</Button>
        <small class="muted">{savedAt && text === last?.markdown ? (unsaved.value > 0 && pendingIds().has(last.id) ? `Version ${savedAt} is kept on this device and is stored when the server answers.` : `Version ${savedAt} saved.`) : "Not saved yet; finishing saves it for you."} The notation never affects your grade.</small>
      </div>
      {previous ? (
        <details>
          <summary>Your proof from the earlier attempt on this problem</summary>
          <div class="preview-box"><Markdown text={previous.markdown} /></div>
        </details>
      ) : null}
      {earlier ? (
        <details>
          <summary>Earlier version {earlier.version}</summary>
          <div class="preview-box"><Markdown text={earlier.markdown} /></div>
        </details>
      ) : null}
    </section>
  );
}
