import { addDays, dayOf, daysBetween, weekdayMon0, type Day } from "./dates.ts";
import {
  FRONTIER_BAND,
  MAX_RECALL_CARDS_PER_DAY,
  SESSION_MINUTES,
  SESSION_START_WEEK,
  STRETCH_BAND,
  TECHNIQUE_REPEAT_DAYS,
  TRACKS,
  WEEK8_RESOLVE_NEED,
  expectedScore,
  type Track,
} from "./rules.ts";
import type { Problem } from "./content.ts";
import type { Settings, State } from "./state.ts";

export type ReasonCode =
  | "least-recent-track"
  | "stretch"
  | "proof-rewrite"
  | "resolve-due"
  | "parked-return"
  | "miss-response"
  | "recall"
  | "session";

export interface PlanReason {
  code: ReasonCode;
  /** Expected chance of solving unaided; null where no single problem is meant. */
  expected: number | null;
  track: Track | null;
  detail: string;
}

export interface PlanItem {
  kind: "recall" | "frontier" | "stretch" | "resolve" | "parked" | "rewrite" | "knowledge" | "timed-packet" | "session";
  minutes: number;
  reason: PlanReason;
  problemId?: string | null;
  problemIds?: string[];
  cardIds?: string[];
  techniqueIds?: string[];
  /** Two packets of three problems for a 90-minute session. */
  packets?: [string[], string[]];
}

export interface TodayPlan {
  date: Day;
  /** Program week, 1-based, counted from the first logged event. */
  week: number;
  dayMinutes: number;
  items: PlanItem[];
  notices: string[];
}

export const dayMinutesFor = (s: Settings): number => Math.min(75, Math.max(30, Math.round((s.weeklyHours * 60) / 6)));

const problemMinutes = (p: Problem): number => (p.level <= 2 ? 20 : p.level === 3 ? 30 : 45);

function lastPracticeDay(state: State): Record<Track, Day | undefined> {
  const out = {} as Record<Track, Day | undefined>;
  for (const id of state.attemptOrder) {
    const a = state.attempts[id];
    const p = a && state.catalog[a.problemId];
    if (!a || !p) continue;
    for (const t of p.tracks) {
      const d = dayOf(a.startedAt);
      const cur = out[t];
      if (cur === undefined || d > cur) out[t] = d;
    }
  }
  return out;
}

function recentTechniques(state: State, today: Day): Set<string> {
  const used = new Set<string>();
  for (const id of state.attemptOrder) {
    const a = state.attempts[id];
    const p = a && state.catalog[a.problemId];
    if (!a || !p) continue;
    const age = daysBetween(dayOf(a.startedAt), today);
    if (age >= 0 && age < TECHNIQUE_REPEAT_DAYS) for (const t of p.techniques) used.add(t);
  }
  return used;
}

function nodeOpen(state: State, track: Track, level: number): boolean {
  const n = state.nodes.find((x) => x.track === track && x.level === level);
  return n?.status === "unlocked" || n?.status === "passed";
}

function trackOrder(state: State): Track[] {
  const last = lastPracticeDay(state);
  const focus = new Set(state.settings.trackFocus);
  return [...TRACKS].sort((a, b) => {
    const fa = focus.size === 0 || focus.has(a) ? 0 : 1;
    const fb = focus.size === 0 || focus.has(b) ? 0 : 1;
    if (fa !== fb) return fa - fb;
    const la = last[a] ?? "";
    const lb = last[b] ?? "";
    if (la !== lb) return la < lb ? -1 : 1;
    return TRACKS.indexOf(a) - TRACKS.indexOf(b);
  });
}

function pickInBand(
  state: State,
  track: Track,
  band: { min: number; max: number; target: number },
  avoid: ReadonlySet<string>,
  exclude: ReadonlySet<string>,
): { problem: Problem; expected: number } | undefined {
  const rating = state.ratings[track].rating;
  let best: { problem: Problem; expected: number; dist: number } | undefined;
  for (const p of Object.values(state.catalog)) {
    if (!p.tracks.includes(track) || state.byProblem[p.id]?.length || exclude.has(p.id)) continue;
    if (!nodeOpen(state, track, p.level)) continue;
    if (p.techniques.some((t) => avoid.has(t))) continue;
    const expected = expectedScore(rating, p.rating);
    if (expected < band.min || expected > band.max) continue;
    const dist = Math.abs(expected - band.target);
    if (!best || dist < best.dist - 1e-12 || (Math.abs(dist - best.dist) <= 1e-12 && p.id < best.problem.id)) {
      best = { problem: p, expected, dist };
    }
  }
  return best && { problem: best.problem, expected: best.expected };
}

function mondayOf(day: Day): Day {
  return addDays(day, -weekdayMon0(day));
}

/**
 * Builds today's plan from replayed state. It serves problems you are 55-75% likely to solve,
 * rotates tracks, and never mentions streaks or speed.
 */
export function plan(state: State, today: Day, settings: Settings = state.settings): TodayPlan {
  const view: State = settings === state.settings ? state : { ...state, settings };
  const week = state.startDay === undefined ? 1 : Math.floor(daysBetween(state.startDay, today) / 7) + 1;
  const dayMinutes = dayMinutesFor(settings);
  const items: PlanItem[] = [];
  const notices: string[] = [];
  let total = 0;
  const add = (item: PlanItem, mandatory = false): boolean => {
    if (!mandatory && total + item.minutes > dayMinutes) return false;
    items.push(item);
    total += item.minutes;
    return true;
  };
  const planned = new Set<string>();
  const trackOf = (p: Problem): Track => p.tracks[0] ?? "algebra";
  const expectedOf = (p: Problem): number => expectedScore(view.ratings[trackOf(p)].rating, p.rating);

  const dueCards = Object.values(view.cards)
    .filter((c) => c.dueDay <= today)
    .sort((a, b) => (a.dueDay === b.dueDay ? (a.id < b.id ? -1 : 1) : a.dueDay < b.dueDay ? -1 : 1))
    .slice(0, MAX_RECALL_CARDS_PER_DAY);
  if (dueCards.length > 0) {
    add(
      {
        kind: "recall",
        cardIds: dueCards.map((c) => c.id),
        minutes: dueCards.length,
        reason: { code: "recall", expected: null, track: null, detail: `${dueCards.length} recall card${dueCards.length === 1 ? "" : "s"} due` },
      },
      true,
    );
  }

  const sessionDone = Object.values(view.packets).some((p) => p.kind === "session" && p.finishedAt && dayOf(p.finishedAt) >= mondayOf(today));
  if (week >= SESSION_START_WEEK && !sessionDone && weekdayMon0(today) >= settings.sessionDay) {
    const packets = sessionPackets(view);
    if (packets) {
      add(
        {
          kind: "session",
          minutes: SESSION_MINUTES,
          packets,
          problemIds: [...packets[0], ...packets[1]],
          reason: { code: "session", expected: null, track: null, detail: "weekly 90-minute session: two packets of three" },
        },
        true,
      );
      return { date: today, week, dayMinutes, items, notices };
    }
    notices.push("The weekly session needs six unattempted Putnam-level problems in content; none are available yet.");
  }

  if (!view.placement.done && view.attemptOrder.length === 0) notices.push("Placement has not started: the first packet sets your starting nodes.");

  const dueFollowups = view.followups.filter((f) => f.dueDay <= today).sort((a, b) => (a.dueDay < b.dueDay ? -1 : a.dueDay > b.dueDay ? 1 : a.id < b.id ? -1 : 1));

  const rewrite = dueFollowups.find((f) => f.kind === "rewrite");
  if (rewrite?.problemId) {
    const p = view.catalog[rewrite.problemId];
    if (p) {
      planned.add(p.id);
      add({ kind: "rewrite", problemId: p.id, minutes: problemMinutes(p), reason: { code: "miss-response", expected: expectedOf(p), track: trackOf(p), detail: "execution miss yesterday: rewrite the solution from scratch" } });
    }
  }

  // Frontier: the least recently practised track with a problem in the band.
  const avoid = recentTechniques(view, today);
  const order = trackOrder(view);
  let frontierTrack: Track | undefined;
  let frontierTech: string[] = [];
  const last = lastPracticeDay(view);
  for (const t of order) {
    const pick = pickInBand(view, t, FRONTIER_BAND, avoid, planned);
    if (!pick) continue;
    frontierTrack = t;
    frontierTech = pick.problem.techniques;
    planned.add(pick.problem.id);
    const since = last[t];
    add(
      {
        kind: "frontier",
        problemId: pick.problem.id,
        minutes: problemMinutes(pick.problem),
        reason: { code: "least-recent-track", expected: pick.expected, track: t, detail: since ? `${t} was last practised on ${since}` : `${t} has not been practised yet` },
      },
      true,
    );
    break;
  }
  if (!frontierTrack) notices.push("No unattempted problem sits in the 55-75% band for any open track; add problems or open another node.");

  const knowledge = dueFollowups.find((f) => f.kind === "knowledge");
  if (knowledge) {
    const p = knowledge.problemId ? view.catalog[knowledge.problemId] : undefined;
    if (p) planned.add(p.id);
    add({
      kind: "knowledge",
      problemId: p?.id ?? null,
      techniqueIds: knowledge.techniqueIds,
      minutes: p ? problemMinutes(p) : 10,
      reason: { code: "miss-response", expected: p ? expectedOf(p) : null, track: p ? trackOf(p) : null, detail: "knowledge miss: read the technique card, then a level-1 ladder problem" },
    });
  }

  const dueResolve = [...view.resolveQueue].sort((a, b) => (a.dueDay < b.dueDay ? -1 : a.dueDay > b.dueDay ? 1 : a.problemId < b.problemId ? -1 : 1)).find((r) => r.dueDay <= today);
  if (dueResolve) {
    const p = view.catalog[dueResolve.problemId];
    if (p && !planned.has(p.id)) {
      planned.add(p.id);
      add({ kind: "resolve", problemId: p.id, minutes: problemMinutes(p), reason: { code: "resolve-due", expected: expectedOf(p), track: trackOf(p), detail: `re-solve due since ${dueResolve.dueDay}: you needed help the first time` } });
    }
  } else if (week >= SESSION_START_WEEK && view.resolveComparisons.length < WEEK8_RESOLVE_NEED) {
    const compared = new Set(view.resolveComparisons.map((c) => c.problemId));
    const p = Object.values(view.catalog)
      .filter((c) => !planned.has(c.id) && !compared.has(c.id) && firstAttemptInWeek1(view, c.id))
      .sort((a, b) => (a.id < b.id ? -1 : 1))[0];
    if (p) {
      planned.add(p.id);
      add({ kind: "resolve", problemId: p.id, minutes: problemMinutes(p), reason: { code: "resolve-due", expected: expectedOf(p), track: trackOf(p), detail: "then-versus-now: re-solve a week-1 problem and compare time to first idea" } });
    }
  }

  const stretchDay = view.startDay !== undefined && daysBetween(view.startDay, today) % 2 === 1;
  if (stretchDay) {
    const weak = weakProof(view, planned);
    if (weak) {
      planned.add(weak.problem.id);
      add({ kind: "rewrite", problemId: weak.problem.id, minutes: problemMinutes(weak.problem), reason: { code: "proof-rewrite", expected: expectedOf(weak.problem), track: trackOf(weak.problem), detail: `proof self-graded ${weak.grade} of 10: rewrite it toward 8 or more` } });
    } else {
      for (const t of order) {
        if (t === frontierTrack) continue;
        const pick = pickInBand(view, t, STRETCH_BAND, new Set([...avoid, ...frontierTech]), planned);
        if (!pick) continue;
        planned.add(pick.problem.id);
        add({ kind: "stretch", problemId: pick.problem.id, minutes: problemMinutes(pick.problem), reason: { code: "stretch", expected: pick.expected, track: t, detail: "a stretch problem from a different track, harder than your usual" } });
        break;
      }
    }
  }

  const parked = view.parked.filter((x) => x.returnOn <= today).sort((a, b) => (a.returnOn < b.returnOn ? -1 : 1))[0];
  if (parked) {
    const p = view.catalog[parked.problemId];
    if (p && !planned.has(p.id)) {
      planned.add(p.id);
      add({ kind: "parked", problemId: p.id, minutes: problemMinutes(p), reason: { code: "parked-return", expected: expectedOf(p), track: trackOf(p), detail: `parked on ${parked.since}: you said you would come back` } });
    }
  }

  const timed = dueFollowups.find((f) => f.kind === "timed-packet");
  if (timed) {
    const ids: string[] = [];
    for (const t of order) {
      const pick = pickInBand(view, t, FRONTIER_BAND, avoid, planned);
      if (pick) {
        ids.push(pick.problem.id);
        planned.add(pick.problem.id);
      }
      if (ids.length === 3) break;
    }
    if (ids.length > 0) {
      const limit = ids.reduce((sum, id) => sum + problemMinutes(view.catalog[id] as Problem), 0);
      add({ kind: "timed-packet", problemIds: ids, minutes: limit, reason: { code: "miss-response", expected: null, track: null, detail: "triage miss: a timed packet to practise choosing what to attempt" } });
    }
  }

  return { date: today, week, dayMinutes, items, notices };
}

function firstAttemptInWeek1(state: State, problemId: string): boolean {
  const firstId = state.byProblem[problemId]?.[0];
  const first = firstId ? state.attempts[firstId] : undefined;
  if (!first || state.startDay === undefined || first.firstIdeaMinutes === undefined) return false;
  return daysBetween(state.startDay, dayOf(first.startedAt)) < 7;
}

function weakProof(state: State, planned: ReadonlySet<string>): { problem: Problem; grade: number } | undefined {
  const weak = state.proofGate.grades.filter((g) => g.best < 8 && !planned.has(g.problemId));
  weak.sort((a, b) => (a.problemId < b.problemId ? -1 : 1));
  const g = weak[0];
  const p = g && state.catalog[g.problemId];
  return p && g ? { problem: p, grade: g.best } : undefined;
}

/** Two packets of three from one old Putnam half where possible, otherwise the easiest unattempted Putnam-level problems. */
function sessionPackets(state: State): [string[], string[]] | undefined {
  const pool = Object.values(state.catalog).filter((p) => p.level >= 4 && !state.byProblem[p.id]?.length);
  const halves = new Map<string, Problem[]>();
  for (const p of pool) {
    const m = /^putnam-(\d{4})-([ab])\d$/.exec(p.id);
    if (!m) continue;
    const key = `${m[1]}-${m[2]}`;
    halves.set(key, [...(halves.get(key) ?? []), p]);
  }
  const full = [...halves.entries()].filter(([, ps]) => ps.length === 6).sort(([a], [b]) => (a < b ? 1 : -1))[0];
  const six = (full ? full[1] : [...pool].sort((a, b) => a.rating - b.rating || (a.id < b.id ? -1 : 1)).slice(0, 6)).sort((a, b) => (a.id < b.id ? -1 : 1));
  if (six.length < 6) return undefined;
  const ids = six.map((p) => p.id);
  return [ids.slice(0, 3), ids.slice(3, 6)];
}

