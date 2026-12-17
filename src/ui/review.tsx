import { signal } from "@preact/signals";
import { useEffect, useState } from "preact/hooks";
import { REVIEW_DAILY_LIMIT } from "../rules.ts";
import { Button } from "./common.tsx";
import { act, getStore, makeEvent, model } from "./model.ts";

/** Reviews running now, and why the last one on an attempt did not land. */
const running = signal<Record<string, true>>({});
const failed = signal<Record<string, string>>({});

const REASON: Record<string, string> = {
  "no-key": "no Anthropic key was found",
  cap: `today's ${REVIEW_DAILY_LIMIT} reviews are used`,
  pdf: "the problem's PDF could not be fetched",
};

/** The links the review fetches the problem from: the original, then its Web Archive copy. */
const urlsOf = (p: { where: string; archiveUrl?: string | undefined }): string[] => [p.where, ...(p.archiveUrl ? [p.archiveUrl] : [])];

/** Asks the local server for Claude's review of the attempt's latest saved proof and appends the answer. Never throws: a failure leaves the self-grade standing. */
export async function requestReview(attemptId: string): Promise<void> {
  const m = model.value;
  const a = m?.loaded.state.attempts[attemptId];
  const p = a && m?.loaded.state.catalog[a.problemId];
  const draft = m?.extras.drafts[attemptId]?.at(-1);
  if (!m || !a || !p || p.kind !== "proof" || !draft || draft.markdown.trim() === "" || running.value[attemptId]) return;
  if (getStore().kind !== "file") {
    failed.value = { ...failed.value, [attemptId]: "reviews need the local server; this browser store has none" };
    return;
  }
  running.value = { ...running.value, [attemptId]: true };
  const { [attemptId]: _gone, ...rest } = failed.value;
  failed.value = rest;
  try {
    const r = await fetch("/api/review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ problemId: p.id, label: p.label, urls: urlsOf(p), proof: draft.markdown }) });
    const j = (await r.json()) as { error?: string; reason?: string; grade?: number; verdict?: string; firstGap?: unknown; missing?: string[]; model?: string; inputTokens?: number; outputTokens?: number };
    if (!r.ok) throw new Error(REASON[j.reason ?? ""] ?? j.error ?? "the review failed");
    await act([makeEvent("proof.reviewed", { attemptId, version: draft.version, grade: j.grade, verdict: j.verdict, ...(j.firstGap ? { firstGap: j.firstGap } : {}), missing: j.missing ?? [], model: j.model, inputTokens: j.inputTokens, outputTokens: j.outputTokens })]);
  } catch (e) {
    failed.value = { ...failed.value, [attemptId]: (e as Error).message === "Failed to fetch" ? "the server could not be reached (offline?)" : (e as Error).message };
  } finally {
    const { [attemptId]: _done, ...left } = running.value;
    running.value = left;
  }
}

/** Finishing a proof asks for its review in the background; nothing waits on it. */
export function reviewInBackground(attemptIds: string[]): void {
  for (const id of attemptIds) void requestReview(id);
}

/** What Claude said about a finished proof, or Not reviewed with a Review button. */
export function ReviewPanel({ attemptId }: { attemptId: string }) {
  const m = model.value;
  const a = m?.loaded.state.attempts[attemptId];
  const p = a && m?.loaded.state.catalog[a.problemId];
  if (!m || !a || !p || p.kind !== "proof" || !a.finishedAt || a.selfGrade === undefined) return null;
  const r = a.review;
  if (r) {
    return (
      <section class="panel" aria-label="Claude's review">
        <span class="eyebrow">Claude's review</span>
        <p>Claude graded it {r.grade} of 10; you graded it {a.selfGrade}. The grade that counts is {a.grade}.</p>
        <p>{r.verdict}</p>
        {r.firstGap ? <p><b>First gap.</b> “{r.firstGap.quote}”: {r.firstGap.why}</p> : null}
        {r.missing.length > 0 ? <><span class="eyebrow">Still missing</span><ul>{r.missing.map((x) => <li key={x}>{x}</li>)}</ul></> : null}
        <p class="muted">{r.model}{r.version !== m.extras.drafts[attemptId]?.at(-1)?.version ? `, on version ${r.version} of your proof` : ""}</p>
      </section>
    );
  }
  const busy = !!running.value[attemptId];
  const why = failed.value[attemptId];
  return (
    <section class="panel" aria-label="Claude's review">
      <span class="eyebrow">Claude's review</span>
      {busy ? <p role="status">Claude is reviewing your proof. Your own grade stands until it answers.</p> : (
        <>
          <p>Not reviewed. Your own grade of {a.selfGrade} stands.{why ? ` Last try: ${why}.` : ""}</p>
          <Button kind="ghost" onClick={() => requestReview(attemptId)} disabled={!m.extras.drafts[attemptId]?.length}>Review</Button>
        </>
      )}
    </section>
  );
}

/** Settings: whether the server found a key, and today's count. */
export function ReviewStatus() {
  const [s, setS] = useState<{ keyFound: boolean; today: number; limit: number } | "none" | undefined>(undefined);
  useEffect(() => {
    if (getStore().kind !== "file") return setS("none");
    fetch("/api/review").then((r) => r.json()).then((j) => setS(j as { keyFound: boolean; today: number; limit: number }), () => setS("none"));
  }, []);
  return (
    <div>
      <h2>Claude review</h2>
      {s === undefined ? <p class="muted">Checking…</p> : s === "none" ? <p class="muted">Reviews need the local server (<code>npm run server</code>); none answered.</p> : (
        <p role="status">{s.keyFound ? "An Anthropic key was found." : "No Anthropic key was found; see the README for the Keychain command."} {s.today} of {s.limit} reviews used today.</p>
      )}
    </div>
  );
}
