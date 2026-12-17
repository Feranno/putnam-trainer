import { unavailable } from "../../skills.ts";
import { useState } from "preact/hooks";
import { Button, Link } from "../common.tsx";
import type { JournalFields } from "../extras.ts";
import { act, makeEvent, model } from "../model.ts";
import { ReviewPanel } from "../review.tsx";
import { go } from "../router.ts";

const FIELDS = [
  ["firstMove", "First move", "What did you try first?"],
  ["failedIdea", "A failed idea", "What did not work, and why?"],
  ["keyLemma", "Key lemma", "The one fact the solution turns on."],
  ["tool", "Tool", "The technique or theorem you used."],
  ["memoryTag", "Memory tag", "A short name for this trick, for your book of tricks."],
  ["explainIt", "Explain it", "Explain your first move and why it works, in two sentences."],
] as const;

/** A saved journal entry as a record, with no field to change. */
export function SavedJournal({ fields }: { fields: JournalFields }) {
  return (
    <section class="panel journal" aria-label="Saved journal">
      <span class="eyebrow">Your journal entry</span>
      {FIELDS.filter(([k]) => fields[k].trim() !== "").map(([k, label]) => (
        <p key={k}><span class="eyebrow">{label}</span><br />{fields[k]}</p>
      ))}
    </section>
  );
}

export function JournalScreen({ attemptId }: { attemptId: string }) {
  const m = model.value;
  const [v, setV] = useState<Record<string, string>>({});
  if (!m) return null;
  const state = m.loaded.state;
  const a = state.attempts[attemptId];
  const p = a && state.catalog[a.problemId];
  if (!a || !p) return <section class="panel"><p>This attempt is not in your log.</p><Link to="today">Back to Today</Link></section>;
  // A problem that has left practice keeps its journal as a record; nothing new is added for it.
  if (unavailable(state, p.id)) {
    const saved = m.extras.journals[attemptId];
    return (
      <>
        <section class="panel"><h2>{p.label}</h2><p>This problem has left practice, so its journal is a record only.</p><Link to="today">Back to Today</Link></section>
        {saved ? <SavedJournal fields={saved} /> : null}
      </>
    );
  }
  const tags = state.tricks.map((t) => t.tag);
  const save = async (): Promise<void> => {
    const saved = await act([makeEvent("journal.saved", { attemptId, ...Object.fromEntries(FIELDS.map(([k]) => [k, (v[k] ?? "").trim()])) })]);
    if (saved) go("today");
  };
  return (
    <>
    <ReviewPanel attemptId={attemptId} />
    <form class="panel journal" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <span class="eyebrow">Journal for {p.label}</span>
      <h2>Debrief</h2>
      <p class="muted">Five lines and one explanation. Saving releases the full XP of this problem{a.journalAt ? " (already saved once; saving again adds nothing)" : ""}.</p>
      {FIELDS.map(([k, label, hint]) => (
        <label key={k}>
          <span class="eyebrow">{label}</span>
          <input value={v[k] ?? ""} placeholder={hint} list={k === "memoryTag" ? "tags" : undefined} onInput={(e) => setV({ ...v, [k]: (e.target as HTMLInputElement).value })} />
        </label>
      ))}
      <datalist id="tags">{tags.map((t) => <option key={t} value={t} />)}</datalist>
      <div class="row"><Button type="submit">Save journal</Button><Link to="today">Skip for now</Link></div>
    </form>
    </>
  );
}
