import { unavailable } from "../../skills.ts";
import { useState } from "preact/hooks";
import type { PlanItem } from "../../plan.ts";
import { hintUnlockMinutes, problemMinutes } from "../../rules.ts";
import type { State } from "../../state.ts";
import { xpOf } from "../../xp.ts";
import { openAttemptFor, startAttempt, timedPacketOf } from "../actions.ts";
import { Button, Link, levelWord, minutesText, pct, techName, TRACK_NAME, useNow } from "../common.tsx";
import { act, makeEvent, model, newId } from "../model.ts";
import { clock } from "../clock.ts";
import { go } from "../router.ts";
import { Placement, PlacementReport, placementSkipped } from "./placement.tsx";
import { NextStage } from "./stages.tsx";

const KIND_LABEL: Record<PlanItem["kind"], string> = {
  recall: "Recall",
  frontier: "Frontier problem",
  stretch: "Stretch problem",
  resolve: "Re-solve",
  parked: "Parked problem",
  rewrite: "Proof rewrite",
  knowledge: "Knowledge review",
  "timed-packet": "Timed packet",
  session: "Weekly session",
  "putnam-intro": "Putnam introduction",
  lesson: "Lesson",
  "skill-review": "Technique review",
  quiz: "Quiz",
  exam: "Rank exam",
};

/** What finishing a task opens: the techniques that wait on it, or the node it counts toward. */
export function opensText(state: State, item: PlanItem, problemId: string | null | undefined): string | undefined {
  const techs = item.techniqueIds ?? (problemId ? state.catalog[problemId]?.techniques : undefined) ?? [];
  const unlocks = state.content.techniques.filter((t) => t.prerequisites.some((q) => techs.includes(q)) && state.skills[t.id]?.status !== "mastered");
  if (unlocks.length > 0) return `opens ${techs.slice(0, 1).map((t) => techName(state, t)).join("")} → ${unlocks.slice(0, 2).map((t) => t.name).join(", ")}`;
  const p = problemId ? state.catalog[problemId] : undefined;
  if (p) {
    const node = state.nodes.find((n) => n.track === (p.tracks[0] ?? "algebra") && n.level === p.level);
    if (node) return `counts toward ${TRACK_NAME[node.track]} L${node.level}: ${node.solves} of 3 solves open L${node.level + 1}`;
  }
  return undefined;
}

/** A triage-miss packet: the problems and minutes recorded when it started stay fixed, however the plan changes after work begins. */
function TimedPacket({ item, state, packetId }: { item: PlanItem; state: State; packetId: string }) {
  const rec = state.packets[packetId];
  const now = useNow(1000);
  if (!rec) return <div class="row"><Button onClick={() => act([makeEvent("packet.started", { packetId, kind: "timed", problemIds: item.problemIds ?? [] })])}>Start the packet</Button></div>;
  const startedMs = Date.parse(rec.startedAt);
  const planned = rec.problemIds.reduce((n, pid) => n + problemMinutes(state.catalog[pid]?.level ?? 1), 0);
  const elapsed = Math.max(0, (now - startedMs) / 60_000);
  const timeUp = !rec.finishedAt && elapsed >= planned;
  // Only attempts the packet itself started count (their ids carry its id), and only work finished before the planned time is spent or the packet is closed, whichever is first.
  const endMs = Math.min(startedMs + planned * 60_000, rec.finishedAt ? Date.parse(rec.finishedAt) : Number.POSITIVE_INFINITY);
  const finishedInTime = (a: { finishedAt?: string | undefined } | undefined): boolean => !!a?.finishedAt && Date.parse(a.finishedAt) <= endMs;
  const own = (pid: string) => (state.byProblem[pid] ?? []).map((a) => state.attempts[a]).find((a) => a && a.mode === "learn" && timedPacketOf(state, a) === packetId);
  // The deadline is read when the button is pressed, not from the last render.
  const begin = async (pid: string): Promise<void> => {
    const st = model.value?.loaded.state;
    const r = st?.packets[packetId];
    if (!st || !r || r.finishedAt || (clock.now().getTime() - Date.parse(r.startedAt)) / 60_000 >= planned) return;
    await startAttempt(st, pid, "learn", "today", { since: Date.parse(r.startedAt), timedPacket: packetId });
  };
  return (
    <div>
      <p class="clock-line" aria-label="Packet time">{minutesText(elapsed)} of {planned} planned minutes{timeUp ? ". The planned time is spent: no new problem starts; finish the packet." : ""}</p>
      <ul class="list">
        {rec.problemIds.map((pid) => {
          const a = own(pid);
          return (
            <li key={pid} class="row between">
              <span>{state.catalog[pid]?.label ?? pid}</span>
              {finishedInTime(a) ? <small class="muted">done</small> : a?.finishedAt ? <small class="muted">finished after the packet's time</small> : rec.finishedAt ? null : unavailable(state, pid) ? <small class="muted">no longer offered</small> : <Button kind="ghost" disabled={timeUp} onClick={() => begin(pid)}>{a ? "Continue" : "Start"}</Button>}
            </li>
          );
        })}
      </ul>
      {rec.finishedAt ? <p class="muted">Packet finished.</p> : <Button onClick={() => act([makeEvent("packet.finished", { packetId })])}>Finish the packet</Button>}
    </div>
  );
}

function ItemCard({ item, index, state, timedId }: { item: PlanItem; index: number; state: State; timedId: string }) {
  const [swapped, setSwapped] = useState(false);
  const alt = item.alternate;
  const problemId = swapped && alt ? alt.problemId : item.problemId;
  const p = problemId ? state.catalog[problemId] : undefined;
  const expected = swapped && alt ? alt.expected : item.reason.expected;
  const first = item.techniqueIds?.[0];
  let title = KIND_LABEL[item.kind];
  if (p) title = p.label;
  else if (item.kind === "lesson" || item.kind === "skill-review") title = (item.techniqueIds ?? []).map((t) => techName(state, t)).join(", ");
  else if (item.kind === "recall") title = `${item.cardIds?.length ?? 0} recall card${item.cardIds?.length === 1 ? "" : "s"} due`;
  else if (item.kind === "session") title = item.packetId && item.packets ? `Weekly sitting: packet ${item.packets[0].length > 0 ? 1 : 2} of 2 waits, 90 minutes` : "Weekly sitting: two packets of three, 90 minutes each";
  else if (item.kind === "quiz") title = `Quiz of ${item.problemIds?.length ?? 0} problems, no hints`;
  const opens = opensText(state, item, problemId);

  const start = async (): Promise<void> => {
    switch (item.kind) {
      case "recall":
      case "skill-review":
        return go("review");
      case "lesson":
        return go(`lesson/${first}`);
      case "quiz": {
        const id = item.packetId ?? `quiz-${newId("q")}`;
        if (!state.packets[id]) await act([makeEvent("packet.started", { packetId: id, kind: "timed", problemIds: item.problemIds ?? [] })]);
        return go(`quiz/${id}`);
      }
      case "session":
        return go(`session/${item.packetId ?? "new"}`);
      case "knowledge":
        // With no ladder problem to attempt, the follow-up is answered by reading the technique's own page.
        if (!problemId) return go(first ? `lesson/${first}` : "review");
        break;
      default:
    }
    if (problemId) await startAttempt(state, problemId, item.kind === "resolve" ? "resolve" : "learn");
  };
  const verb = item.kind === "recall" || item.kind === "skill-review" ? "Review" : item.kind === "lesson" ? "Open lesson" : item.kind === "session" ? "Open session" : item.kind === "quiz" ? "Open quiz" : "Start";
  return (
    <li class={`task ${item.optional ? "optional" : ""}`}>
      <div class="task-head">
        <span class="num">{String(index + 1).padStart(2, "0")}</span>
        <span class="eyebrow">{KIND_LABEL[item.kind]}{item.optional ? " · optional, outside today's minutes" : ""}</span>
        <span class="muted">{item.minutes} min</span>
      </div>
      <h3>{title}</h3>
      <p class="meta">
        {p ? <>{levelWord(p.level)} · {TRACK_NAME[p.tracks[0] ?? ""] ?? ""}</> : item.reason.track ? TRACK_NAME[item.reason.track] : null}
        {expected !== null && expected !== undefined ? <> · {pct(expected)} expected solve chance</> : null}
        {p ? <> · hints after {hintUnlockMinutes(p.level)} min</> : null}
      </p>
      <p class="why">{item.reason.detail}</p>
      {opens ? <p class="opens">{opens}</p> : null}
      {item.kind === "timed-packet" ? <TimedPacket item={item} state={state} packetId={timedId} /> : null}
      <div class="row">
        {item.kind === "timed-packet" || item.kind === "exam" ? null : <Button onClick={start}>{verb}</Button>}
        {alt && item.problemId ? (
          <Button kind="ghost" onClick={() => setSwapped(!swapped)} title={`Swap for ${state.catalog[alt.problemId]?.label ?? alt.problemId}`}>
            {swapped ? "Use the first one" : "Swap"}
          </Button>
        ) : null}
      </div>
    </li>
  );
}

export function Today() {
  const m = model.value;
  if (!m) return null;
  const state = m.loaded.state;
  const xp = xpOf(state);
  const week = xp.weeks.find((w) => w.week === m.plan.week)?.xp ?? 0;
  // An open placement stays reachable however many other tasks have been started since.
  const showPlacement = !state.placement.done && state.settings.experience !== "none" && (!!state.placement.packetId || (!placementSkipped.value && state.attemptOrder.filter((id) => state.attempts[id]?.mode !== "placement").length === 0));
  // A started packet stays listed until it is finished, even if the plan would no longer build it.
  // An open recorded packet stays reachable after midnight and keeps its own id; a new one is named for today.
  const open = Object.values(state.packets).filter((p) => p.kind === "timed" && p.id.startsWith("timed-") && !p.finishedAt).at(-1);
  const timedId = open?.id ?? `timed-${m.today}`;
  const items = open && !m.plan.items.some((i) => i.kind === "timed-packet")
    ? [...m.plan.items, { kind: "timed-packet" as const, problemIds: open.problemIds, minutes: open.problemIds.reduce((n, pid) => n + problemMinutes(state.catalog[pid]?.level ?? 1), 0), reason: { code: "miss-response" as const, expected: null, track: null, detail: "triage miss: a timed packet to practise choosing what to attempt" } }]
    : m.plan.items;
  return (
    <div class="grid two">
      <div>
        <div class="row between header-row">
          <h2>Week {m.plan.week}</h2>
          <span class="xp" aria-label={`XP this week ${Math.round(week)} of ${xp.goal}`}>
            <span class="bar-track"><span class="bar-fill" style={{ width: `${Math.min(100, (week / xp.goal) * 100)}%` }} /></span>
            <b>{Math.round(week)}</b> of {xp.goal} XP this week
          </span>
        </div>
        {showPlacement ? <Placement /> : null}
        {state.placement.done && state.placement.results.length > 0 && state.attemptOrder.length <= state.placement.results.length + 1 ? <PlacementReport /> : null}
        <ul class="tasks">
          {items.map((it, i) => <ItemCard timedId={timedId} key={`${it.kind}-${it.problemId ?? it.packetId ?? it.techniqueIds?.join(",") ?? i}`} item={it} index={i} state={state} />)}
        </ul>
        {items.length === 0 && !showPlacement ? <p class="muted">Nothing is planned today. Any past problem is open from the <Link to="map" kind="plain">Level map</Link>.</p> : null}
        {m.plan.notices.map((n) => <p key={n} class="notice">{n}</p>)}
        <p class="muted">Take the tasks in any order. A miss brings help, never a penalty, and goals are weekly, so a quiet day costs nothing.</p>
      </div>
      <aside class="side">
        <NextStage stages={m.stages} />
        <div class="panel">
          <span class="eyebrow">After each solve</span>
          <p>Debrief in your journal: explain the first move and why it works. A problem earns its full XP once the journal is saved.</p>
        </div>
        <div class="panel">
          <span class="eyebrow">Milestones</span>
          <ul class="list">
            {state.milestones.filter((x) => !x.achievedAt).slice(0, 3).map((x) => <li key={x.id}>{x.label}<small class="muted"> {x.have} of {x.need}</small></li>)}
          </ul>
          <Link to="progress">All milestones</Link>
        </div>
      </aside>
    </div>
  );
}
