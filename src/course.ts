import { addDays, type Day } from "./dates.ts";
import { CORE_TRACKS, GOAL_CHOICES, HATS, HAT_EXAM_XP, PACE_DAYS, PASS_SOLVES, focusThreshold, nodeXp, type Level, type Track } from "./rules.ts";
import type { State } from "./state.ts";
import { xpEntries, xpOf } from "./xp.ts";

export interface Finish {
  /** XP a day this estimate assumes. */
  perDay: number;
  days: number;
  date: Day;
}

export interface CourseSummary {
  /** The lowest of the four core tracks' highest open levels: the level the whole course has reached. */
  level: Level;
  /** Estimated XP of the whole course: every node plus the four exams. */
  totalXp: number;
  /** Estimated XP already covered: solves toward each node, earned hats, and the levels below a placed start. */
  doneXp: number;
  /** doneXp over totalXp, 0 to 1. */
  progress: number;
  passedNodes: number;
  /** All XP earned over the estimated XP the learner's own work covers (doneXp less the levels a placement skipped); null until three nodes are passed. */
  pace: number | null;
  remainingXp: number;
  /** At the daily goal, and at each of 30, 45, 60 and 75 XP a day. */
  atGoal: Finish;
  atChoices: Finish[];
  /** At the last 14 days' average, once 14 days exist and some XP was earned in them. */
  atRecent: Finish | null;
}

const finishAt = (remaining: number, perDay: number, today: Day): Finish => {
  // Nearest whole day, which is how the finish dates the plan was approved on (658, 439, 329 and 263 days) were counted.
  const days = remaining <= 0 ? 0 : Math.round(remaining / perDay);
  return { perDay, days, date: addDays(today, days) };
};

/** The course as a whole: where you are, how much of it is done and when it ends at a daily pace. */
export function courseOf(state: State, today: Day): CourseSummary {
  const present = state.nodes.filter((n) => n.status !== "absent");
  const earned = new Set(state.ranks.map((r) => r.hat));
  const nodesXp = present.reduce((n, x) => n + nodeXp(x.level), 0);
  const examsXp = HATS.reduce((n, h) => n + HAT_EXAM_XP[h], 0);
  const totalXp = nodesXp + examsXp;
  let doneXp = 0;
  let skippedXp = 0;
  let passedNodes = 0;
  for (const n of present) {
    // Levels a placement skipped count as done: the learner starts above them.
    const skipped = state.placement.done && n.level < (state.placement.startNodes[n.track as Track] ?? 1);
    const share = n.status === "passed" || skipped ? 1 : Math.min(1, n.solves / PASS_SOLVES);
    doneXp += nodeXp(n.level) * share;
    if (skipped) skippedXp += nodeXp(n.level);
    if (n.status === "passed") passedNodes++;
  }
  for (const h of HATS) {
    if (!earned.has(h)) continue;
    doneXp += HAT_EXAM_XP[h];
  }
  const xp = xpOf(state, today);
  // Everything earned over the estimate that earned work covers, so work in progress counts on both sides; levels a placement skipped earned nothing.
  const covered = doneXp - skippedXp;
  const pace = passedNodes >= 3 && covered > 0 ? xp.total / covered : null;
  const remainingXp = Math.max(0, totalXp - doneXp) * (pace ?? 1);
  const highest = (track: string): number => Math.max(0, ...state.nodes.filter((n) => n.track === track && (n.status === "unlocked" || n.status === "passed")).map((n) => n.level));
  const level = Math.max(1, Math.min(...CORE_TRACKS.map(highest))) as Level;
  const recent = xp.days.slice(-PACE_DAYS);
  const average = recent.length >= PACE_DAYS ? recent.reduce((n, d) => n + d.xp, 0) / PACE_DAYS : 0;
  return {
    level,
    totalXp,
    doneXp,
    progress: totalXp === 0 ? 0 : doneXp / totalXp,
    passedNodes,
    pace,
    remainingXp,
    atGoal: finishAt(remainingXp, state.settings.dailyXpGoal, today),
    atChoices: GOAL_CHOICES.map((g) => finishAt(remainingXp, g, today)),
    atRecent: average > 0 ? finishAt(remainingXp, average, today) : null,
  };
}

export interface FocusSummary {
  /** 0 before the first 100 XP. Level k comes at 50 k (k + 1) total XP. */
  level: number;
  xp: number;
  /** XP still to earn for the next level. */
  toNext: number;
  /** The day each level was reached, in order. */
  reached: { level: number; day: Day }[];
}

/** Focus levels follow total XP alone: they never go down and open nothing. */
export function focusOf(state: State): FocusSummary {
  const reached: FocusSummary["reached"] = [];
  let xp = 0;
  let level = 0;
  for (const e of xpEntries(state)) {
    xp += e.xp;
    while (xp >= focusThreshold(level + 1) - 1e-9) {
      level++;
      reached.push({ level, day: e.day });
    }
  }
  return { level, xp, toNext: Math.max(0, focusThreshold(level + 1) - xp), reached };
}
