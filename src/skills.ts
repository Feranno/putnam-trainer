import type { Grade } from "ts-fsrs";
import { addCard, scheduler } from "./cards.ts";
import type { Problem } from "./content.ts";
import { addDays, dayAtOffset, offsetMinutes, type Day } from "./dates.ts";
import { ancestorDepths, hasGraph } from "./graph.ts";
import {
  IMPLICIT_FACTOR,
  IMPLICIT_PUSH_MIN,
  IMPLICIT_WINDOW_DAYS,
  MASTERY_STREAK,
  PLACEMENT_PREREQ_REVIEW_DAYS,
  PLACEMENT_REVIEW_DAYS,
  UNLOCK_SCORE,
} from "./rules.ts";
import type { Technique } from "./schema.ts";
import type { Skill, State } from "./state.ts";
import type { Track } from "./rules.ts";

export const techniqueCardId = (techniqueId: string): string => `technique-${techniqueId}`;

export function emptySkills(techniqueIds: readonly string[]): Record<string, Skill> {
  const out: Record<string, Skill> = Object.create(null) as Record<string, Skill>;
  for (const id of techniqueIds) {
    out[id] = { status: "locked", cardId: null, dueDay: null, lastSeen: null, implicitCredit: 0, uses: 0, streak: 0, taughtDay: null };
  }
  return out;
}

/** The recall grade an attempt's score gives its techniques: 0.8 or more Good, 0.6 or more Hard, otherwise Again. */
export const gradeOfScore = (score: number): 1 | 2 | 3 => (score >= 0.8 - 1e-9 ? 3 : score >= UNLOCK_SCORE - 1e-9 ? 2 : 1);

/**
 * A finished, scored attempt reviews each technique its problem uses (its memory, its streak) and credits the
 * technique's prerequisites. A successful use pushes a prerequisite card that is due inside the credit window forward
 * instead of leaving it to be reviewed again.
 */
export function creditAttempt(s: State, p: Problem, score: number, startedDay: Day, at: string): void {
  const now = new Date(at);
  const day = at.slice(0, 10);
  for (const tid of p.techniques) {
    const skill = s.skills[tid];
    if (!skill) continue;
    skill.uses++;
    skill.taughtDay ??= startedDay;
    skill.lastSeen = day;
    skill.streak = score >= UNLOCK_SCORE ? skill.streak + 1 : 0;
    const card = s.cards[techniqueCardId(tid)];
    if (card) {
      card.fsrs = scheduler.next(card.fsrs, now, gradeOfScore(score) as Grade).card;
      card.dueDay = dayAtOffset(card.fsrs.due, offsetMinutes(at));
      card.reviews++;
    }
    for (const [q, depth] of ancestorDepths(s.content.techniques, tid)) {
      const pre = s.skills[q];
      if (!pre) continue;
      const credit = score * IMPLICIT_FACTOR ** depth;
      pre.implicitCredit += credit;
      pre.lastSeen = day;
      const qc = s.cards[techniqueCardId(q)];
      if (qc && score >= UNLOCK_SCORE && credit >= IMPLICIT_PUSH_MIN) {
        const until = addDays(day, IMPLICIT_WINDOW_DAYS);
        if (qc.dueDay <= until) {
          qc.dueDay = until;
          qc.fsrs = { ...qc.fsrs, due: new Date(now.getTime() + IMPLICIT_WINDOW_DAYS * 86_400_000) };
        }
      }
    }
  }
}

/** Placement: a solved problem marks its techniques mastered, and their prerequisites with them. */
export function placeSolved(s: State, p: Problem): void {
  for (const tid of p.techniques) {
    const skill = s.skills[tid];
    if (!skill) continue;
    skill.placedDepth = Math.min(skill.placedDepth ?? 0, 0);
    for (const q of ancestorDepths(s.content.techniques, tid).keys()) {
      const pre = s.skills[q];
      if (pre) pre.placedDepth = Math.min(pre.placedDepth ?? Infinity, 1);
    }
  }
}

/** A technique is taught in the node of its first track at its level: ready needs that node unlocked or passed. */
export function nodeOpenFor(s: State, t: Technique): boolean {
  const n = s.nodes.find((x) => x.track === t.tracks[0] && x.level === t.level);
  return n?.status === "unlocked" || n?.status === "passed";
}

/**
 * A lesson needs the exercises it teaches with: as many of its apply problems as mastery takes in a row must already be reached, each on its own
 * track's node. The level numbers alone do not say so, because a technique's exercises can sit on tracks whose node is still closed.
 */
export function exercisesReached(s: State, t: Technique): boolean {
  const reached = t.ladder.apply.filter((id) => s.catalog[id] && problemReached(s, s.catalog[id] as Problem)).length;
  return reached >= Math.min(MASTERY_STREAK, t.ladder.apply.length);
}

/** New work may only be a live practice problem: exam papers and retired stubs stay readable in history but are never queued or offered again. */
export function offerable(p: Problem | undefined): p is Problem {
  return p !== undefined && !p.exam && !p.withheld && p.source !== "retired";
}

/** A saved packet row naming a problem that has since left practice: its recorded work stays readable, but nothing new may begin on it. */
export const unavailable = (s: State, problemId: string): boolean => s.catalog[problemId] !== undefined && !offerable(s.catalog[problemId]);

/** A problem the learner has reached: its level's node is open on one of its tracks. Lessons, reviews and quizzes offer only these. */
export function problemReached(s: State, p: Problem): boolean {
  return p.tracks.some((t) => s.nodes.some((n) => n.track === t && n.level === p.level && (n.status === "unlocked" || n.status === "passed")));
}

/** What keeps a technique locked, in one condition: a prerequisite not mastered yet, or its level's node not open. */
export function lockReason(s: State, t: Technique): { kind: "prerequisite"; techniqueId: string } | { kind: "node"; track: Track; level: number } | { kind: "exercises" } | undefined {
  const missing = t.prerequisites.find((q) => s.skills[q]?.status !== "mastered");
  if (missing) return { kind: "prerequisite", techniqueId: missing };
  if (!nodeOpenFor(s, t)) return { kind: "node", track: t.tracks[0] as Track, level: t.level };
  if (!exercisesReached(s, t)) return { kind: "exercises" };
  return undefined;
}

/** Latches mastery (a streak of two with every prerequisite mastered, or placement), then sets each status and syncs card fields. */
export function evaluateSkills(s: State, at: string): void {
  const techniques = s.content.techniques;
  let changed = true;
  while (changed) {
    changed = false;
    for (const t of techniques) {
      const skill = s.skills[t.id];
      if (!skill || skill.status === "mastered") continue;
      const prereqsMastered = t.prerequisites.every((q) => s.skills[q]?.status === "mastered");
      // Solves of a locked lesson's problems before its level opens are kept, but only an open lesson can be mastered from them; placement is unaffected.
      if (skill.placedDepth !== undefined || (prereqsMastered && skill.streak >= MASTERY_STREAK && nodeOpenFor(s, t) && exercisesReached(s, t))) {
        skill.status = "mastered";
        skill.masteredAt = at;
        const first = skill.placedDepth === undefined ? 1 : skill.placedDepth === 0 ? PLACEMENT_REVIEW_DAYS : PLACEMENT_PREREQ_REVIEW_DAYS;
        if (hasGraph(techniques)) addCard(s, { id: techniqueCardId(t.id), kind: "technique", techniqueId: t.id, prompt: `${t.name}: when do you reach for it?`, answer: t.trigger }, at, first);
        changed = true;
      }
    }
  }
  for (const t of techniques) {
    const skill = s.skills[t.id];
    if (!skill) continue;
    if (skill.status !== "mastered") {
      const open = t.prerequisites.every((q) => s.skills[q]?.status === "mastered");
      skill.status = !open || !nodeOpenFor(s, t) || !exercisesReached(s, t) ? "locked" : skill.uses > 0 ? "learning" : "ready";
    }
    const card = s.cards[techniqueCardId(t.id)];
    skill.cardId = card?.id ?? null;
    skill.dueDay = card?.dueDay ?? null;
  }
}
