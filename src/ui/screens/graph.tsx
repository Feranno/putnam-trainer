import { ancestorDepths, hasGraph } from "../../graph.ts";
import { PASS_SOLVES, TRACKS, UNLOCK_SOLVES, type Track } from "../../rules.ts";
import type { State } from "../../state.ts";
import type { Technique } from "../../schema.ts";
import { Button, Link, levelWord, TRACK_NAME, techName } from "../common.tsx";
import { model } from "../model.ts";
import { go } from "../router.ts";

type NodeView = "locked" | "ready" | "learning" | "mastered" | "due";

export const viewOf = (state: State, id: string, today: string): NodeView => {
  const sk = state.skills[id];
  if (!sk) return "locked";
  if (sk.status === "mastered" && sk.dueDay !== null && sk.dueDay <= today) return "due";
  return sk.status;
};

/** Techniques in track columns, in rows by their longest prerequisite chain. */
export function layout(techniques: readonly Technique[]): Map<string, { col: number; row: number }> {
  const out = new Map<string, { col: number; row: number }>();
  const depth = (id: string, seen = new Set<string>()): number => {
    if (seen.has(id)) return 0;
    const t = techniques.find((x) => x.id === id);
    if (!t || t.prerequisites.length === 0) return 0;
    return 1 + Math.max(...t.prerequisites.map((q) => depth(q, new Set([...seen, id]))));
  };
  const taken = new Set<string>();
  for (const t of techniques) {
    const col = Math.max(0, TRACKS.indexOf((t.tracks[0] ?? "algebra") as Track));
    let row = depth(t.id);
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
export function nextStep(state: State, id: string): { text: string; to?: string; label?: string } {
  const sk = state.skills[id];
  const t = state.content.techniques.find((x) => x.id === id);
  if (!t) return { text: "Unknown technique." };
  const lessonable = (x: Technique): boolean => x.ladder.apply.some((p) => state.catalog[p] && !state.byProblem[p]?.length);
  if (sk?.status === "locked") {
    const gaps = [...ancestorDepths(state.content.techniques, id).entries()].filter(([q]) => state.skills[q]?.status !== "mastered").sort((a, b) => b[1] - a[1]);
    const ready = gaps.map(([q]) => state.content.techniques.find((x) => x.id === q)).find((x): x is Technique => !!x && state.skills[x.id]?.status !== "locked");
    if (ready && lessonable(ready)) return { text: `Missing ${gaps.map(([q]) => techName(state, q)).join(", ")}. Start with ${ready.name}.`, to: `lesson/${ready.id}`, label: `Learn ${ready.name}` };
    const nearest = state.content.techniques.find((x) => state.skills[x.id]?.status === "ready" && lessonable(x));
    return { text: `Missing ${gaps.map(([q]) => techName(state, q)).join(", ") || "a prerequisite"}. The content has no practice for it yet.${nearest ? ` The nearest ready technique is ${nearest.name}.` : ""}`, ...(nearest ? { to: `lesson/${nearest.id}`, label: `Learn ${nearest.name}` } : {}) };
  }
  if (sk?.status === "mastered") return { text: sk.dueDay ? `Next review ${sk.dueDay}.` : "Mastered.", to: "review", label: "Review it" };
  if (lessonable(t)) return { text: "A lesson is ready.", to: `lesson/${id}`, label: sk?.status === "learning" ? "Continue the lesson" : "Learn it" };
  return { text: "No practice problems are listed for this technique yet.", to: `lesson/${id}`, label: "Open its page" };
}

function SkillGraph({ state, today, selected }: { state: State; today: string; selected: string | null }) {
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
            return <line key={`${q}>${t.id}`} class="edge" x1={a.x + W / 2} y1={a.y} x2={b.x + W / 2} y2={b.y + H} marker-end="url(#arrow)" />;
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
          const step = nextStep(state, sel.id);
          const sk = state.skills[sel.id];
          const unlocks = techs.filter((x) => x.prerequisites.includes(sel.id));
          const problems = Object.values(state.catalog).filter((p) => p.techniques.includes(sel.id));
          return (
            <div class="panel">
              <span class="eyebrow">{viewOf(state, sel.id, today)}</span>
              <h3>{sel.name}</h3>
              <p>{sel.trigger}</p>
              <p class="eyebrow">Needs</p>
              <ul class="list">{sel.prerequisites.length ? sel.prerequisites.map((q) => <li key={q}>{techName(state, q)} <small class="muted">{state.skills[q]?.status}</small></li>) : <li class="muted">Nothing</li>}</ul>
              <p class="eyebrow">Unlocks</p>
              <ul class="list">{unlocks.length ? unlocks.map((x) => <li key={x.id}>{x.name}</li>) : <li class="muted">Nothing yet</li>}</ul>
              <p class="eyebrow">Problems ({problems.length})</p>
              <ul class="list">{problems.slice(0, 5).map((p) => <li key={p.id}>{p.label} <small class="muted">{levelWord(p.level)}</small></li>)}</ul>
              <p class="eyebrow">Next review</p>
              <p>{sk?.dueDay ?? "Not yet mastered"}</p>
              <p class="why">{step.text}</p>
              {step.to ? <Button onClick={() => go(step.to as string)}>{step.label}</Button> : null}
            </div>
          );
        })() : <div class="panel"><p class="muted">Select a technique to see what it needs, what it opens and its next step.</p></div>}
      </aside>
    </div>
  );
}

function LevelMap({ state }: { state: State }) {
  const gate = state.proofGate;
  return (
    <div>
      <div class="map" role="table" aria-label="Level map">
        <div role="row" class="map-row head">
          <span role="columnheader" />
          {[1, 2, 3, 4, 5, 6].map((l) => <span role="columnheader" key={l} class={l === 4 ? "gate-col" : ""}>{levelWord(l)}</span>)}
        </div>
        {TRACKS.map((t) => (
          <div role="row" class="map-row" key={t}>
            <span role="rowheader">{TRACK_NAME[t]}</span>
            {[1, 2, 3, 4, 5, 6].map((l) => {
              const n = state.nodes.find((x) => x.track === t && x.level === l);
              if (!n || n.status === "absent") return <span role="cell" key={l} class={`cell absent ${l === 4 ? "gate-col" : ""}`}>no contest practice</span>;
              return (
                <span role="cell" key={l} class={`cell ${n.status} ${l === 4 ? "gate-col" : ""}`}>
                  <b>{n.status}</b>
                  <small>{n.solves} of {PASS_SOLVES} solves</small>
                  {n.status === "locked" ? <small>{n.blockedBy === "proof-gate" ? "waits for the proof gate" : `needs ${UNLOCK_SOLVES} solves in L${l - 1}`}</small> : null}
                </span>
              );
            })}
          </div>
        ))}
      </div>
      <p class="muted">The dashed line before L4 is the proof gate: {gate.have} of {gate.need} written proofs graded 8 or more. {gate.open ? "It is open." : "Level 4 opens with it, plus three solves in the L3 node to its left."}</p>
    </div>
  );
}

export function GraphScreen({ tab, selected }: { tab: "graph" | "map"; selected: string | null }) {
  const m = model.value;
  if (!m) return null;
  const state = m.loaded.state;
  return (
    <div>
      <div class="tabs" role="tablist">
        <Link to="graph" kind={tab === "graph" ? "primary" : "ghost"}>Skill graph</Link>
        <Link to="graph?tab=map" kind={tab === "map" ? "primary" : "ghost"}>Level map</Link>
      </div>
      {tab === "map" ? <LevelMap state={state} /> : <SkillGraph state={state} today={m.today} selected={selected} />}
    </div>
  );
}

