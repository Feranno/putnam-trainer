import { PASS_SOLVES, PROOF_GATE_LEVEL } from "../rules.ts";
import type { State } from "../state.ts";

export type StageId = "bell" | "chunin" | "valley" | "hokage";

export interface Stage {
  id: StageId;
  name: string;
  /** The kernel milestone this scene is unlocked by, in plain words. */
  milestone: string;
  unlocked: boolean;
  have: number;
  need: number;
  /** What stands between you and this scene, or what unlocked it. */
  detail: string;
}

/**
 * The four Naruto scenes as an achievement system. Each unlocks from a milestone the kernel already computes, so the
 * scenes add no currency, counter or event: replaying the same log always gives the same stages.
 */
export function stagesOf(state: State): Stage[] {
  const level = (n: number) => state.nodes.filter((x) => x.level === n && x.status !== "absent");
  const l7 = level(PROOF_GATE_LEVEL).filter((n) => n.status === "unlocked" || n.status === "passed");
  const l9 = level(9);
  const l9Passed = l9.filter((n) => n.status === "passed");
  const l9Best = Math.max(0, ...l9.map((n) => n.solves));
  const gate = state.proofGate;
  return [
    {
      id: "bell",
      name: "Team 7 bell test",
      milestone: "From the start: L1 Genin",
      unlocked: true,
      have: 1,
      need: 1,
      detail: "Your training ground. It stays open for the whole course.",
    },
    {
      id: "chunin",
      name: "Chūnin Exams",
      milestone: `The proof gate: ${gate.need} written proofs graded 8 or more`,
      unlocked: gate.open,
      have: Math.min(gate.have, gate.need),
      need: gate.need,
      detail: gate.open ? "The gate is open: four written proofs graded 8 or more." : `${gate.have} of ${gate.need} written proofs graded 8 or more.`,
    },
    {
      id: "valley",
      name: "Valley of the End",
      milestone: "The line into the Putnam levels: a level-7 node opens",
      unlocked: l7.length > 0,
      have: Math.min(l7.length, 1),
      need: 1,
      detail: l7.length > 0 ? `${l7.length} level-7 node${l7.length === 1 ? " is" : "s are"} open.` : gate.open ? "The gate is open; a level-7 node still needs three solves in the L6 node to its left." : "Level 7 waits for the proof gate and three solves in the L6 node to its left.",
    },
    {
      id: "hokage",
      name: "Hokage Rock",
      milestone: "L9 mastery: a level-9 node passed",
      unlocked: l9Passed.length > 0,
      have: Math.min(l9Passed.length, 1),
      need: 1,
      detail: l9Passed.length > 0 ? `${l9Passed.length} level-9 node${l9Passed.length === 1 ? " is" : "s are"} passed.` : `The best level-9 node has ${l9Best} of ${PASS_SOLVES} solves and also needs its rating threshold.`,
    },
  ];
}

/** The scene the app wears: the player's pick if it is unlocked, otherwise the furthest one unlocked. */
export function currentStage(stages: readonly Stage[], pick: string | null): Stage {
  const picked = stages.find((s) => s.id === pick && s.unlocked);
  return picked ?? [...stages].reverse().find((s) => s.unlocked) ?? (stages[0] as Stage);
}
