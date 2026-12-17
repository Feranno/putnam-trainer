import { ancestorDepths, hasGraph } from "../../graph.ts";
import { HAT_NAME, LEVELS, PASS_SOLVES, PROOF_GATE_LEVEL, TRACKS, UNLOCK_SOLVES, hatForLevel, type Track } from "../../rules.ts";
import { lockReason, problemReached } from "../../skills.ts";
import type { State } from "../../state.ts";
import type { Technique } from "../../schema.ts";
import type { TodayPlan } from "../../plan.ts";
import { openAttemptFor, startAttempt } from "../actions.ts";
import { Button, Link, levelWord, TRACK_NAME, techName } from "../common.tsx";
import { model } from "../model.ts";
import { go } from "../router.ts";

type NodeView = "locked" | "ready" | "learning" | "mastered" | "due";

/** Exam problems stay hidden until their exam, and retired ones only exist so an old log replays; neither is listed as practice. */
const listable = (p: { exam?: boolean | undefined; withheld?: boolean | undefined; source: string }): boolean => !p.exam && !p.withheld && p.source !== "retired";

export const viewOf = (state: State, id: string, today: string): NodeView => {
  const sk = state.skills[id];
  if (!sk) return "locked";
  if (sk.status === "mastered" && sk.dueDay !== null && sk.dueDay <= today) return "due";
  return sk.status;
};

/**
 * Techniques in track columns, one row per level of dependency: a technique always sits below every prerequisite, and a
 * collision in a column moves it further down, never above something it needs.
 */
export function layout(techniques: readonly Technique[]): Map<string, { col: number; row: number }> {
  const byId = new Map(techniques.map((t) => [t.id, t]));
  const depthCache = new Map<string, number>();
  const depth = (id: string, seen: Set<string>): number => {
    const known = depthCache.get(id);
    if (known !== undefined) return known;
    const t = byId.get(id);
    if (!t || seen.has(id) || t.prerequisites.length === 0) return 0;
    const d = 1 + Math.max(...t.prerequisites.map((q) => depth(q, new Set([...seen, id]))));
    depthCache.set(id, d);
    return d;
  };
  const order = [...techniques].sort((x, y) => depth(x.id, new Set()) - depth(y.id, new Set()));
  const out = new Map<string, { col: number; row: number }>();
  const taken = new Set<string>();
  for (const t of order) {
    const col = Math.max(0, TRACKS.indexOf((t.tracks[0] ?? "algebra") as Track));
    let row = Math.max(0, ...t.prerequisites.flatMap((q) => (out.has(q) ? [(out.get(q) as { row: number }).row + 1] : [])));
    while (taken.has(`${col}:${row}`)) row++;
    taken.add(`${col}:${row}`);
    out.set(t.id, { col, row });
  }
  return out;
}

const W = 150;
const H = 46;
const GX = 22;
const GY = 38;

/** The next step that closes a gap: a lesson, a review, or the content notice when nothing can supply one. */
export function nextStep(state: State, id: string, plan: TodayPlan): { text: string; to?: string; label?: string; startProblem?: string } {
  const sk = state.skills[id];
  const t = state.content.techniques.find((x) => x.id === id);
  if (!t) return { text: "Unknown technique." };
  const lessonable = (x: Technique): boolean => x.ladder.apply.some((p) => state.catalog[p] && problemReached(state, state.catalog[p]) && !state.byProblem[p]?.length);
  if (sk?.status === "locked") {
    const why = lockReason(state, t);
    if (why?.kind === "node") {
      const node = state.nodes.find((n) => n.track === why.track && n.level === why.level);
      return { text: `Locked until the ${TRACK_NAME[why.track]} level ${why.level} node opens${node?.blockedBy ? ` (${blockText(state, node.blockedBy, why.level)})` : ""}.` };
    }
    if (why?.kind === "exercises") return { text: "Locked until two of its exercises are on levels you have opened, on their own tracks." };
    const gaps = [...ancestorDepths(state.content.techniques, id).entries()].filter(([q]) => state.skills[q]?.status !== "mastered").sort((a, b) => b[1] - a[1]);
    // Today's planner already chose the step, possibly on a prerequisite that is already mastered (a review after a miss).
    // The graph opens exactly what Today opens for that item.
    const related = new Set([...ancestorDepths(state.content.techniques, id).keys()]);
    const planned = plan?.items.find((i) => (i.kind === "lesson" || i.kind === "skill-review" || i.kind === "knowledge") && i.techniqueIds?.some((q) => related.has(q)));
    // The item's first technique, as Today opens it, even when a later tag is the one this node depends on.
    const first = planned?.techniqueIds?.[0];
    const missing = gaps.map(([q]) => techName(state, q)).join(", ");
    if (planned && first) {
      const name = techName(state, first);
      if (planned.kind === "skill-review") return { text: `Missing ${missing}. Today's plan reviews ${name} first.`, to: "review", label: `Review ${name}` };
      if (planned.kind === "knowledge" && planned.problemId) return { text: `Missing ${missing}. Today's plan has you practise ${state.catalog[planned.problemId]?.label ?? "a problem"} first.`, startProblem: planned.problemId, label: `Start ${state.catalog[planned.problemId]?.label ?? "the problem"}` };
      return { text: `Missing ${missing}. Start with ${name}. It is on Today's list.`, to: `lesson/${first}`, label: `Learn ${name}` };
    }
    // Nothing is scheduled: any gap with unused practice is open anyway, and only when none has any is the content missing.
    const ready = gaps.map(([q]) => state.content.techniques.find((x) => x.id === q)).find((x): x is Technique => !!x && state.skills[x.id]?.status !== "locked" && lessonable(x));
    if (ready) return { text: `Missing ${missing}. Today's plan has not scheduled it, but ${ready.name} has practice ready.`, to: `lesson/${ready.id}`, label: `Learn ${ready.name}` };
    const nearest = state.content.techniques.find((x) => state.skills[x.id]?.status === "ready" && lessonable(x));
    return { text: `Missing ${gaps.map(([q]) => techName(state, q)).join(", ") || "a prerequisite"}. The content has no practice for it yet.${nearest ? ` The nearest ready technique is ${nearest.name}.` : ""}`, ...(nearest ? { to: `lesson/${nearest.id}`, label: `Learn ${nearest.name}` } : {}) };
  }
  if (sk?.status === "mastered") {
    // The Review screen works from the planner's queue: the button appears for exactly the techniques that queue holds, due early or not.
    const due = !!sk.dueDay && sk.dueDay <= plan.date;
    const queued = plan.items.some((i) => i.kind === "skill-review" && i.techniqueIds?.includes(id));
    const text = queued ? "Today's plan reviews it." : sk.dueDay ? (due ? `Review due since ${sk.dueDay}; today's reviews are for other techniques first.` : `Next review ${sk.dueDay}.`) : "Mastered.";
    return { text, ...(queued ? { to: "review", label: "Review it" } : {}) };
  }
  if (lessonable(t)) return { text: "A lesson is ready.", to: `lesson/${id}`, label: sk?.status === "learning" ? "Continue the lesson" : "Learn it" };
  return { text: "No practice problems are listed for this technique yet.", to: `lesson/${id}`, label: "Open its page" };
}

function SkillGraph({ state, today, plan, selected }: { state: State; today: string; plan: TodayPlan; selected: string | null }) {
  const techs = state.content.techniques;
  const pos = layout(techs);
  const rows = Math.max(1, ...[...pos.values()].map((p) => p.row + 1));
  const width = TRACKS.length * (W + GX);
  const height = rows * (H + GY);
  const xy = (id: string): { x: number; y: number } => {
    const p = pos.get(id) ?? { col: 0, row: 0 };
    return { x: p.col * (W + GX) + GX / 2, y: p.row * (H + GY) + 8 };
  };
  const sel = selected ? techs.find((t) => t.id === selected) : undefined;
  return (
    <div class="grid two graph">
      <div class="graph-scroll">
        {!hasGraph(techs) ? <p class="notice">The content has no prerequisite links between techniques yet, so every technique stands alone and no lessons are scheduled. Mastery is still tracked.</p> : null}
        <svg viewBox={`0 0 ${width} ${height}`} width={width} role="group" aria-label="Skill graph">
          <defs>
            <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="currentColor" /></marker>
          </defs>
          {TRACKS.map((t, i) => <text key={t} x={i * (W + GX) + GX / 2} y={height - 2} class="col-label">{TRACK_NAME[t]}</text>)}
          {techs.flatMap((t) => t.prerequisites.map((q) => {
            const a = xy(q);
            const b = xy(t.id);
            return <line key={`${q}>${t.id}`} class="edge" x1={a.x + W / 2} y1={a.y + H} x2={b.x + W / 2} y2={b.y} marker-end="url(#arrow)" />;
          }))}
          {techs.map((t) => {
            const { x, y } = xy(t.id);
            const v = viewOf(state, t.id, today);
            const card = state.skills[t.id]?.cardId ? state.cards[state.skills[t.id]!.cardId as string] : undefined;
            const shade = v === "mastered" || v === "due" ? 0.35 + 0.65 * Math.min(1, (card?.fsrs.stability ?? 1) / 60) : 1;
            return (
              <g key={t.id} class={`node ${v} ${selected === t.id ? "sel" : ""}`} transform={`translate(${x} ${y})`} tabindex={0} role="button" aria-label={`${t.name}: ${v}`} onClick={() => go(`graph?node=${t.id}`)} onKeyDown={(e) => { if (e.key === "Enter") go(`graph?node=${t.id}`); }}>
                <rect width={W} height={H} rx={8} style={{ "--shade": String(shade) }} />
                <text x={8} y={19}>{t.name.length > 22 ? `${t.name.slice(0, 21)}…` : t.name}</text>
                <text x={8} y={36} class="state">{v}</text>
              </g>
            );
          })}
        </svg>
        <p class="legend muted">Locked, ready, learning, mastered, due. A darker mastered node is a steadier memory.</p>
      </div>
      <aside class="side">
        {sel ? (() => {
          const step = nextStep(state, sel.id, plan);
          const sk = state.skills[sel.id];
          const unlocks = techs.filter((x) => x.prerequisites.includes(sel.id));
          const problems = Object.values(state.catalog).filter((p) => listable(p) && p.techniques.includes(sel.id));
          return (
            <div class="panel">
              <span class="eyebrow">{viewOf(state, sel.id, today)}</span>
              <h3>{sel.name}</h3>
              {sk?.status === "locked" ? null : <p>{sel.trigger}</p>}
              <p class="eyebrow">Needs</p>
              <ul class="list">{sel.prerequisites.length ? sel.prerequisites.map((q) => <li key={q}>{techName(state, q)} <small class="muted">{state.skills[q]?.status}</small></li>) : <li class="muted">Nothing</li>}</ul>
              <p class="eyebrow">Unlocks</p>
              <ul class="list">{unlocks.length ? unlocks.map((x) => <li key={x.id}>{x.name}</li>) : <li class="muted">Nothing yet</li>}</ul>
              {sk?.status === "locked" ? null : (
                <>
                  <p class="eyebrow">Problems ({problems.length})</p>
                  <ul class="list">{problems.slice(0, 5).map((p) => <li key={p.id}>{p.label} <small class="muted">{levelWord(p.level)}</small></li>)}</ul>
                </>
              )}
              <p class="eyebrow">Next review</p>
              <p>{sk?.dueDay ?? "Not yet mastered"}</p>
              <p class="why">{step.text}</p>
              {step.startProblem ? <Button onClick={() => startAttempt(state, step.startProblem as string, "learn")}>{step.label}</Button> : step.to ? <Button onClick={() => go(step.to as string)}>{step.label}</Button> : null}
            </div>
          );
        })() : <div class="panel"><p class="muted">Select a technique to see what it needs, what it opens and its next step.</p></div>}
      </aside>
    </div>
  );
}

/** The planner's own step toward a locked node: the plan item whose problem sits in the node it waits on, or a proof for the gate. */
function unlockItem(state: State, plan: TodayPlan, t: Track, level: number, blockedBy: string | undefined) {
  // Only the node to the left or the proof gate is closed by solving: more solves cannot open a node a rank exam or core level 5 waits on.
  if (blockedBy === "hat" || blockedBy === "core-level-5") return undefined;
  return plan.items.find((i) => {
    const p = i.problemId ? state.catalog[i.problemId] : undefined;
    if (!p) return false;
    return blockedBy === "proof-gate" ? p.kind === "proof" : p.tracks.includes(t) && p.level === level - 1;
  });
}

/** " and the Genin exam" while the rank the level needs is not earned, else nothing. */
function rankNeed(state: State, level: number): string {
  const hat = hatForLevel(level);
  return hat !== undefined && !state.ranks.some((r) => r.hat === hat) ? ` and the ${HAT_NAME[hat]} exam` : "";
}

/** Why a locked node is shut, in a few words; the solves rule applies only when the node to the left is what blocks it. */
function blockText(state: State, blockedBy: string | undefined, level: number): string {
  const rank = rankNeed(state, level);
  if (blockedBy === "proof-gate") return "waits for the proof gate";
  if (blockedBy === "hat") return `needs the ${HAT_NAME[hatForLevel(level)!]} exam`;
  if (blockedBy === "core-level-5") return "opens with any core level 5 node";
  return `needs ${UNLOCK_SOLVES} solves in L${level - 1}${rank}`;
}

const LEVEL_SCENE_BASE = (typeof import.meta !== "undefined" && import.meta.env?.BASE_URL) || "/";

/** One scene picture above each level column. Decoration only: it changes no unlock rule. */
function SceneRow({ state }: { state: State }) {
  const open = (l: number): boolean => state.nodes.some((n) => n.level === l && (n.status === "unlocked" || n.status === "passed"));
  const here = Math.max(0, ...LEVELS.filter(open));
  return (
    <div role="row" class="map-row scenes">
      <span role="presentation" />
      {LEVELS.map((l) => (
        <span role="presentation" key={l} class={`scene ${open(l) ? "" : "locked"} ${l === here ? "here" : ""}`}>
          <img src={`${LEVEL_SCENE_BASE}scenes/level-${l}.jpg`} alt="" />
        </span>
      ))}
    </div>
  );
}

function LevelMap({ state, plan, cell }: { state: State; plan: TodayPlan; cell: string | null }) {
  const gate = state.proofGate;
  const [selT, selL] = (cell ?? "").split(":");
  const sel = state.nodes.find((n) => n.track === selT && String(n.level) === selL && n.status !== "absent");
  const problems = sel ? Object.values(state.catalog).filter((p) => listable(p) && p.tracks.includes(sel.track) && p.level === sel.level).sort((a, b) => a.rating - b.rating) : [];
  const step = sel?.status === "locked" ? unlockItem(state, plan, sel.track, sel.level, sel.blockedBy) : undefined;
  const left = sel ? state.nodes.find((n) => n.track === sel.track && n.level === sel.level - 1) : undefined;
  return (
    <div>
      <div class="map" role="table" aria-label="Level map">
        <SceneRow state={state} />
        <div role="row" class="map-row head">
          <span role="columnheader" />
          {LEVELS.map((l) => <span role="columnheader" key={l} class={l === PROOF_GATE_LEVEL ? "gate-col" : ""}>{levelWord(l)}</span>)}
        </div>
        {TRACKS.map((t) => (
          <div role="row" class="map-row" key={t}>
            <span role="rowheader">{TRACK_NAME[t]}</span>
            {LEVELS.map((l) => {
              const n = state.nodes.find((x) => x.track === t && x.level === l);
              if (!n || n.status === "absent") return <span role="cell" key={l} class={`cell absent ${l === PROOF_GATE_LEVEL ? "gate-col" : ""}`}>no contest practice</span>;
              return (
                <span role="cell" key={l} class="cellwrap"><button type="button" class={`cell ${n.status} ${l === PROOF_GATE_LEVEL ? "gate-col" : ""} ${sel === n ? "sel" : ""}`} aria-label={`${TRACK_NAME[t]} ${levelWord(l)}: ${n.status}`} onClick={() => go(`map?cell=${t}:${l}`)}>
                  <b>{n.status}</b>
                  <small>{n.solves} of {PASS_SOLVES} solves</small>
                  {n.status === "locked" ? <small>{blockText(state, n.blockedBy, l)}</small> : null}
                </button></span>
              );
            })}
          </div>
        ))}
      </div>
      <p class="muted">The dashed line before L{PROOF_GATE_LEVEL} is the proof gate: {gate.have} of {gate.need} written proofs graded 8 or more. {gate.open ? "It is open." : `Level ${PROOF_GATE_LEVEL} opens with it, plus three solves in the L${PROOF_GATE_LEVEL - 1} node to its left.`}</p>
      {sel ? (
        <section class="panel" aria-label="Node detail">
          <span class="eyebrow">{TRACK_NAME[sel.track]} · {levelWord(sel.level)} · {sel.status}</span>
          {sel.status === "locked" ? (
            <>
              <p>{sel.blockedBy === "proof-gate" ? `It waits for the proof gate: ${gate.have} of ${gate.need} written proofs graded 8 or more.` : sel.blockedBy === "left-node" ? `It needs ${UNLOCK_SOLVES} solves in ${levelWord(sel.level - 1)}${rankNeed(state, sel.level)}: ${left?.solves ?? 0} so far.` : `It ${blockText(state, sel.blockedBy, sel.level)}.`}</p>
              {step?.problemId ? <Button onClick={() => startAttempt(state, step.problemId as string, step.kind === "resolve" ? "resolve" : "learn")}>Start {state.catalog[step.problemId]?.label} (on Today's list)</Button> : <p class="muted">Today's plan has no problem for this step yet. <Link to="today" kind="plain">Open Today</Link>.</p>}
            </>
          ) : (
            <>
              <p>{sel.solves} of {PASS_SOLVES} solves. Any problem here can be started, new or old.</p>
              <ul class="list">
                {problems.slice(0, 15).map((p) => {
                  const tried = (state.byProblem[p.id] ?? []).length > 0;
                  return <li key={p.id} class="row between"><span>{p.label} <small class="muted">{tried ? "tried" : "new"}</small></span><Button kind="ghost" onClick={() => startAttempt(state, p.id, tried ? "resolve" : "learn")}>{openAttemptFor(state, p.id) ? "Continue" : tried ? "Try again" : "Start"}</Button></li>;
                })}
              </ul>
              {problems.length === 0 ? <p class="muted">No problem is written for this node yet.</p> : null}
            </>
          )}
        </section>
      ) : <p class="muted">Select a level to see what it needs or to open any of its problems.</p>}
    </div>
  );
}

export function GraphScreen({ tab, selected, cell }: { tab: "graph" | "map"; selected: string | null; cell: string | null }) {
  const m = model.value;
  if (!m) return null;
  const state = m.loaded.state;
  return (
    <div>
      <div class="tabs" role="tablist">
        <Link to="graph" kind={tab === "graph" ? "primary" : "ghost"}>Skill graph</Link>
        <Link to="graph?tab=map" kind={tab === "map" ? "primary" : "ghost"}>Level map</Link>
      </div>
      {tab === "map" ? <LevelMap state={state} plan={m.plan} cell={cell} /> : <SkillGraph state={state} today={m.today} plan={m.plan} selected={selected} />}
    </div>
  );
}

