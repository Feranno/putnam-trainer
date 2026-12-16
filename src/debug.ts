import type { Loaded } from "./engine.ts";
import type { TodayPlan } from "./plan.ts";

const r = (n: number): string => n.toFixed(1);

/** Plain-text dump of the plan and derived state: the kernel's only screen. */
export function formatDebug(loaded: Loaded, plan: TodayPlan, store: string): string {
  const { state } = loaded;
  const out: string[] = [];
  out.push(`Putnam trainer kernel debug  |  store: ${store}  |  ${loaded.eventCount} events  |  today ${plan.date}  |  week ${plan.week}`, "");
  out.push(`TODAY (${plan.dayMinutes} minute budget)`);
  if (plan.items.length === 0) out.push("  nothing planned");
  for (const i of plan.items) {
    const what = i.problemId ?? i.problemIds?.join(", ") ?? i.cardIds?.join(", ") ?? i.packets?.map((p) => p.join("+")).join(" | ") ?? "";
    const exp = i.reason.expected === null ? "" : ` expected ${(i.reason.expected * 100).toFixed(0)}%`;
    out.push(`  ${i.kind.padEnd(12)} ${String(i.minutes).padStart(3)} min  ${what}  [${i.reason.code}${exp}${i.reason.track ? ` ${i.reason.track}` : ""}] ${i.reason.detail}`);
  }
  for (const n of plan.notices) out.push(`  note: ${n}`);
  out.push("", "RATINGS");
  for (const [t, v] of Object.entries(state.ratings)) out.push(`  ${t.padEnd(15)} ${r(v.rating).padStart(7)}  (${v.attempts} attempts)`);
  out.push("", "NODES (L1..L6)");
  for (const t of Object.keys(state.ratings)) {
    const row = state.nodes.filter((n) => n.track === t).map((n) => (n.status === "absent" ? "  -  " : `${n.status[0]?.toUpperCase()}${n.solves}${n.blockedBy === "proof-gate" ? "g" : " "}  `));
    out.push(`  ${t.padEnd(15)} ${row.join(" ")}`);
  }
  out.push("  legend: L locked, U unlocked, P passed; digit = solves; g = waiting on the proof gate");
  out.push(`  proof gate: ${state.proofGate.have}/${state.proofGate.need} proofs graded 8+ ${state.proofGate.open ? "(open)" : "(closed)"}`);
  out.push(`  placement: ${state.placement.done ? "done" : "not done"}`);
  out.push("", `QUEUES  recall cards ${Object.keys(state.cards).length}  re-solves ${state.resolveQueue.length}  parked ${state.parked.length}  follow-ups ${state.followups.length}  tricks ${state.tricks.length}`);
  out.push("", "MILESTONES");
  for (const m of state.milestones) out.push(`  [${m.achievedAt ? "x" : " "}] ${m.label} (${m.have}/${m.need})${m.achievedAt ? ` at ${m.achievedAt}` : ""}`);
  const issues = [...loaded.logIssues.map((i) => `line ${i.line}: ${i.message}`), ...state.issues.map((i) => `${i.code}: ${i.message}`)];
  out.push("", `ISSUES (${issues.length})${loaded.ignored ? `  [${loaded.ignored} lines of unknown event types ignored]` : ""}`);
  for (const i of issues) out.push(`  ${i}`);
  return out.join("\n");
}
