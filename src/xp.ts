import { addDays, dayOf, daysBetween, type Day } from "./dates.ts";
import { QUIZ_PROBLEM_MINUTES, REVIEW_XP_SCORE, SKILL_REVIEW_MINUTES, XP_CAP_FACTOR, XP_NO_JOURNAL_SHARE, examTotalMinutes, problemMinutes } from "./rules.ts";
import type { AttemptRecord, State } from "./state.ts";

export type XpKind = "problem" | "lesson" | "review" | "quiz" | "recall" | "exam";

export interface XpEntry {
  at: string;
  day: Day;
  xp: number;
  kind: XpKind;
  attemptId?: string;
}

export interface XpWeek {
  /** Program week, 1-based from the first logged event. */
  week: number;
  xp: number;
  byKind: Record<XpKind, number>;
}

export interface XpDay {
  day: Day;
  xp: number;
}

export interface XpSummary {
  /** The weekly goal: seven days of the daily goal. */
  goal: number;
  /** The daily XP goal setting. */
  dailyGoal: number;
  /** XP earned on `today`, against the daily goal. */
  today: { xp: number; goal: number };
  /** One row per calendar day from the first event to today, 0 on a quiet day. Nothing counts days in a row. */
  days: XpDay[];
  total: number;
  /** Every week from 1 to the latest one with XP, so a quiet week shows as 0. */
  weeks: XpWeek[];
}

const plannedMinutes = (a: AttemptRecord, state: State): number => {
  if (a.activity === "quiz") return QUIZ_PROBLEM_MINUTES;
  if (a.activity === "review") return SKILL_REVIEW_MINUTES;
  return problemMinutes(state.catalog[a.problemId]?.level ?? 1);
};

/**
 * The XP each finished attempt and each graded flashcard earned, with the time it is credited.
 * A problem attempt earns its working minutes (at most 1.5 times the planned minutes): half when it finishes, and the
 * other half when its journal is saved. Lessons, reviews and quizzes earn those minutes times the score. A flashcard
 * earns one minute times its rating share. XP is never removed.
 */
export function xpEntries(state: State): XpEntry[] {
  const out: XpEntry[] = [];
  for (const id of state.attemptOrder) {
    const a = state.attempts[id];
    if (!a?.finishedAt || a.minutes === undefined) continue;
    if (a.activity === "exam") {
      // An exam earns its paper's minutes times the score: each problem is an equal share of them.
      const packet = a.packetId ? state.packets[a.packetId] : undefined;
      const paper = state.content.exams.find((p) => p.id === packet?.paperId);
      if (paper && packet) out.push({ at: a.finishedAt, day: dayOf(a.finishedAt), xp: (examTotalMinutes(paper.contest) / packet.problemIds.length) * (a.score ?? 0), kind: "exam", attemptId: a.id });
      continue;
    }
    const base = Math.min(a.minutes, XP_CAP_FACTOR * plannedMinutes(a, state));
    if (a.activity === "problem") {
      out.push({ at: a.finishedAt, day: dayOf(a.finishedAt), xp: base * XP_NO_JOURNAL_SHARE, kind: "problem", attemptId: a.id });
      if (a.journalAt) out.push({ at: a.journalAt, day: dayOf(a.journalAt), xp: base * (1 - XP_NO_JOURNAL_SHARE), kind: "problem", attemptId: a.id });
    } else {
      out.push({ at: a.finishedAt, day: dayOf(a.finishedAt), xp: base * (a.score ?? 0), kind: a.activity, attemptId: a.id });
    }
  }
  for (const r of state.reviewLog) out.push({ at: r.at, day: dayOf(r.at), xp: REVIEW_XP_SCORE[r.rating], kind: "recall" });
  return out.sort((x, y) => Date.parse(x.at) - Date.parse(y.at));
}

/** Per-week and per-day XP totals, a pure function of the replayed state; `today` defaults to the day of the last event. */
export function xpOf(state: State, today: Day | undefined = state.lastEventAt === undefined ? undefined : dayOf(state.lastEventAt)): XpSummary {
  const dailyGoal = state.settings.dailyXpGoal;
  const goal = dailyGoal * 7;
  const empty = (): Record<XpKind, number> => ({ problem: 0, lesson: 0, review: 0, quiz: 0, recall: 0, exam: 0 });
  const byDay = new Map<Day, number>();
  const weeks = new Map<number, XpWeek>();
  let total = 0;
  if (state.startDay !== undefined) {
    for (const e of xpEntries(state)) {
      const week = Math.floor(daysBetween(state.startDay, e.day) / 7) + 1;
      const w = weeks.get(week) ?? { week, xp: 0, byKind: empty() };
      w.xp += e.xp;
      w.byKind[e.kind] += e.xp;
      weeks.set(week, w);
      byDay.set(e.day, (byDay.get(e.day) ?? 0) + e.xp);
      total += e.xp;
    }
  }
  const last = Math.max(0, ...weeks.keys());
  const list: XpWeek[] = [];
  for (let n = 1; n <= last; n++) list.push(weeks.get(n) ?? { week: n, xp: 0, byKind: empty() });
  const days: XpDay[] = [];
  if (state.startDay !== undefined) {
    const lastDay = [...byDay.keys(), today ?? state.startDay].sort().pop() as Day;
    for (let d = state.startDay; d <= lastDay; d = addDays(d, 1)) days.push({ day: d, xp: byDay.get(d) ?? 0 });
  }
  return { goal, dailyGoal, today: { xp: today === undefined ? 0 : (byDay.get(today) ?? 0), goal: dailyGoal }, days, total, weeks: list };
}
