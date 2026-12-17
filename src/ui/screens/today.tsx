import { useState } from "preact/hooks";
import type { PlanItem } from "../../plan.ts";
import { hintUnlockMinutes } from "../../rules.ts";
import type { State } from "../../state.ts";
import { xpOf } from "../../xp.ts";
import { startAttempt } from "../actions.ts";
import { Button, Link, levelWord, pct, techName, TRACK_NAME } from "../common.tsx";
import { act, makeEvent, model, newId } from "../model.ts";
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

function ItemCard({ item, index, state }: { item: PlanItem; index: number; state: State }) {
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
  else if (item.kind === "session") title = "90-minute sitting, two packets of three";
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
      default:
        if (problemId) await startAttempt(state, problemId, item.kind === "resolve" ? "resolve" : "learn");
    }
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
      <div class="row">
        <Button onClick={start}>{verb}</Button>
        {alt && item.problemId ? (
          <Button kind="ghost" onClick={() => setSwapped(!swapped)} title={`Swap for ${state.catalog[alt.problemId]?.label ?? alt.problemId}`}>
            {swapped ? "Use the first one" : "Swap"}
          </Button>
        ) : null}
        {item.kind === "session" ? null : null}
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
  const showPlacement = !state.placement.done && !placementSkipped.value && state.attemptOrder.filter((id) => state.attempts[id]?.mode !== "placement").length === 0;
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
          {m.plan.items.map((it, i) => <ItemCard key={`${it.kind}-${it.problemId ?? it.packetId ?? it.techniqueIds?.join(",") ?? i}`} item={it} index={i} state={state} />)}
        </ul>
        {m.plan.items.length === 0 && !showPlacement ? <p class="muted">Nothing is planned today. Any past problem is open from the Level map.</p> : null}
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
