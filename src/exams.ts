import type { Problem } from "./content.ts";
import { addDays, dayOf, type Day } from "./dates.ts";
import {
  CONTEST_MINUTES,
  CORE_TRACKS,
  EXAM_RETAKE_DAYS,
  HATS,
  HAT_TRACKS_NEEDED,
  PERFORMANCE_RANGE,
  PUTNAM_QUARTER_MINUTES,
  PUTNAM_SITTING_DAYS,
  TRACKS,
  expectedScore,
  hatEligibleLevel,
  hatOpensLevel,
  type Hat,
  type Track,
} from "./rules.ts";
import type { ExamPaper } from "./schema.ts";
import type { AttemptRecord, PacketRecord, State } from "./state.ts";

/**
 * The rating at which the expected score on the paper's priors equals the score earned: a bisection on the
 * monotone sum of expected(P, prior). A perfect paper has no such rating and a zero paper none either, so they sit at the ends.
 */
export function examPerformance(priors: readonly number[], scores: readonly number[]): number {
  const [lo0, hi0] = PERFORMANCE_RANGE;
  const total = scores.reduce((a, b) => a + b, 0);
  if (total >= priors.length - 1e-9) return hi0;
  if (total <= 1e-9) return lo0;
  let lo: number = lo0;
  let hi: number = hi0;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    const sum = priors.reduce((n, p) => n + expectedScore(mid, p), 0);
    if (sum < total) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Points for one exam problem: a correct answer 1, a wrong or blank one 0, a proof its self-grade over 10; late work is 0. */
export function examProblemScore(problem: Problem, outcome: "solved" | "partial" | "read-solution" | "parked", selfGrade: number | undefined, late: boolean): number {
  if (late || outcome === "read-solution" || outcome === "parked") return 0;
  if (problem.kind === "proof") return selfGrade === undefined ? 0 : selfGrade / 10;
  return outcome === "solved" ? 1 : 0;
}

export const paperOf = (state: State, paperId: string | undefined): ExamPaper | undefined => state.content.exams.find((p) => p.id === paperId);

/**
 * Whether an exam attempt finished inside its time. An AMC or AIME paper is one sitting from the packet start. A
 * Putnam half is one 180-minute sitting from the half's first attempt, or its two quarters of three problems are each
 * a 90-minute sitting from that quarter's first attempt; every sitting must begin within 7 days of the packet.
 */
export function examOnTime(state: State, packet: PacketRecord, attempt: AttemptRecord, finishMs: number): boolean {
  const paper = paperOf(state, packet.paperId);
  if (!paper) return true;
  const packetMs = Date.parse(packet.startedAt);
  if (paper.contest !== "putnam") return finishMs <= packetMs + paper.minutes * 60_000 + 1;
  const startedMs = Date.parse(attempt.startedAt);
  if (startedMs > packetMs + PUTNAM_SITTING_DAYS * 86_400_000) return false;
  const index = packet.problemIds.indexOf(attempt.problemId);
  const inHalf = (from: number, to: number): AttemptRecord[] =>
    packet.problemIds.slice(from, to).flatMap((pid) => (state.byProblem[pid] ?? []).map((id) => state.attempts[id]).filter((a): a is AttemptRecord => a?.packetId === packet.id));
  const firstStart = (from: number, to: number): number => Math.min(Infinity, ...inHalf(from, to).map((a) => Date.parse(a.startedAt)));
  const half = Math.floor(index / 6) * 6;
  const quarter = Math.floor(index / 3) * 3;
  const halfStart = firstStart(half, half + 6);
  const halfMs = CONTEST_MINUTES.putnam * 60_000;
  const quarterMs = PUTNAM_QUARTER_MINUTES * 60_000;
  const overQuarter = (a: AttemptRecord, endMs: number): boolean => {
    const q = Math.floor(packet.problemIds.indexOf(a.problemId) / 3) * 3;
    return endMs > firstStart(q, q + 3) + quarterMs;
  };
  // A half takes one format, fixed by whichever comes first in time: a problem begun past the half's 180 minutes makes it quarter
  // sittings, an answer ending past its quarter's 90 minutes makes it one 180-minute sitting (this answer counts).
  const overEnds = [
    ...(overQuarter(attempt, finishMs) ? [finishMs] : []),
    ...inHalf(half, half + 6).filter((a) => a.id !== attempt.id && a.finishedAt !== undefined && overQuarter(a, Date.parse(a.finishedAt))).map((a) => Date.parse(a.finishedAt as string)),
  ];
  const lateStarts = inHalf(half, half + 6).map((a) => Date.parse(a.startedAt)).filter((t) => t > halfStart + halfMs);
  const quarters = lateStarts.length > 0 && Math.min(...lateStarts) < Math.min(Infinity, ...overEnds);
  const deadline = quarters ? firstStart(quarter, quarter + 3) + quarterMs : halfStart + halfMs;
  return finishMs <= deadline + 1;
}

export interface HatProgress {
  hat: Hat;
  earned: boolean;
  /** Tracks that passed the level below the hat's, or were placed at or above the level it opens. */
  have: number;
  need: number;
  /** The tracks counted: the four core tracks, or all six for Kage. */
  of: number;
  eligible: boolean;
}

const hatTracks = (hat: Hat): readonly Track[] => (hat === "kage" ? TRACKS : CORE_TRACKS);

/** Progress toward one hat's exam. A hat at or below a placed start level counts that track at once. */
export function hatProgress(state: State, hat: Hat): HatProgress {
  const earned = state.ranks.some((r) => r.hat === hat);
  const level = hatEligibleLevel(hat);
  const opens = hatOpensLevel(hat);
  const tracks = hatTracks(hat);
  const have = tracks.filter((t) => {
    if (state.nodes.find((n) => n.track === t && n.level === level)?.status === "passed") return true;
    return state.placement.done && state.placement.startNodes[t] >= opens;
  }).length;
  return { hat, earned, have, need: HAT_TRACKS_NEEDED, of: tracks.length, eligible: !earned && have >= HAT_TRACKS_NEEDED };
}

/** The exam packet that has been started and not finished. */
export const openExam = (state: State): PacketRecord | undefined => Object.values(state.packets).find((p) => p.kind === "exam" && p.finishedAt === undefined);

export const lastExamStart = (state: State): string | undefined =>
  Object.values(state.packets).filter((p) => p.kind === "exam").map((p) => p.startedAt).sort().pop();

/** The first day a new exam may start: 7 days after the last exam started, or undefined when none has. */
export function examAvailableOn(state: State): Day | undefined {
  const last = lastExamStart(state);
  return last === undefined ? undefined : addDays(dayOf(last), EXAM_RETAKE_DAYS);
}

/** The paper a hat's exam uses: one never taken, else the one taken longest ago. */
export function pickPaper(state: State, hat: Hat): ExamPaper | undefined {
  const papers = state.content.exams.filter((p) => p.hat === hat);
  const lastUse = (id: string): string | undefined =>
    Object.values(state.packets).filter((p) => p.kind === "exam" && p.paperId === id).map((p) => p.startedAt).sort().pop();
  const unused = papers.find((p) => lastUse(p.id) === undefined);
  if (unused) return unused;
  return [...papers].sort((a, b) => ((lastUse(a.id) as string) < (lastUse(b.id) as string) ? -1 : (lastUse(a.id) as string) > (lastUse(b.id) as string) ? 1 : 0))[0];
}

export type ExamBlock = "earned" | "not-eligible" | "waiting" | "open-exam" | "no-paper";

export interface ExamOffer {
  hat: Hat;
  progress: HatProgress;
  paper?: ExamPaper;
  /** Why it cannot start now. */
  blocked?: ExamBlock;
  /** The day a retake opens, when the wait is what blocks it. */
  availableOn?: Day;
}

/** Whether a hat's exam may start at `at`, and with which paper. Replay and the plan both ask this. */
export function examOffer(state: State, hat: Hat, at: string): ExamOffer {
  const progress = hatProgress(state, hat);
  const paper = pickPaper(state, hat);
  const base: ExamOffer = { hat, progress, ...(paper ? { paper } : {}) };
  if (progress.earned) return { ...base, blocked: "earned" };
  if (!progress.eligible) return { ...base, blocked: "not-eligible" };
  if (openExam(state)) return { ...base, blocked: "open-exam" };
  const on = examAvailableOn(state);
  if (on !== undefined && dayOf(at) < on) return { ...base, blocked: "waiting", availableOn: on };
  if (!paper) return { ...base, blocked: "no-paper" };
  return base;
}

/** The offer for the lowest hat not yet earned that is eligible, if any; the plan shows it first. */
export function nextExamOffer(state: State, at: string): ExamOffer | undefined {
  for (const hat of HATS) {
    const o = examOffer(state, hat, at);
    if (o.blocked === "earned") continue;
    if (o.progress.eligible) return o;
  }
  return undefined;
}
