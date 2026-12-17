// Constants of the training rules. Each value comes from the approved kernel spec.

export const TRACKS = [
  "algebra",
  "number-theory",
  "combinatorics",
  "geometry",
  "analysis",
  "linear-algebra",
] as const;
export type Track = (typeof TRACKS)[number];

export const LEVELS = [1, 2, 3, 4, 5, 6] as const;
export type Level = (typeof LEVELS)[number];

export const SOURCES = ["putnam", "aime", "amc12", "aops2", "omar", "own"] as const;
export type Source = (typeof SOURCES)[number];

/** Problem-id prefix each source's ids must start with. */
export const SOURCE_PREFIX: Record<Source, string> = {
  putnam: "putnam-",
  aime: "aime-",
  amc12: "amc12",
  aops2: "aops2-",
  omar: "omar-",
  own: "own-",
};

export const MISS_TYPES = ["knowledge", "recognition", "execution", "triage"] as const;
export type MissType = (typeof MISS_TYPES)[number];

/** Rating a player or problem has at AoPS difficulty 1. */
export const PRIOR_BASE = 1000;
export const PRIOR_PER_DIFFICULTY = 150;

/**
 * Rating a track starts at before any evidence: the AIME-level start the plan assumes.
 * A lower start would leave no level-1 problem inside the 55-75% band on day one.
 * settings.startRatings overrides it per track.
 */
export const DEFAULT_START_RATING = 1300;

export const ELO_SCALE = 400;

/** K is 40 for a track's first 10 attempts, 24 up to 40 attempts, 16 after. */
export function kFactor(attemptsBefore: number): number {
  if (attemptsBefore < 10) return 40;
  if (attemptsBefore < 40) return 24;
  return 16;
}

export const HINT_SCORE = { 0: 1.0, 1: 0.8, 2: 0.6, 3: 0.4 } as const;
export const READ_SOLUTION_SCORE = 0.1;
/** A partial result earns half of what the same hint depth earns for a full solve. */
export const PARTIAL_FACTOR = 0.5;

/** Minutes of working time before hint H1-H3 unlock: 10 at L1-L2, 15 at L3, 30 at L4 and above. */
export function hintUnlockMinutes(level: number): number {
  if (level <= 2) return 10;
  if (level === 3) return 15;
  return 30;
}
/** The solution link unlocks at twice the hint time, after the player names where they are stuck. */
export function solutionUnlockMinutes(level: number): number {
  return 2 * hintUnlockMinutes(level);
}

/** Whether a hint may open yet: working minutes, not wall-clock time, must reach the level's unlock time. */
export function canRevealHint(level: number, workingMinutes: number): boolean {
  return workingMinutes + 1e-9 >= hintUnlockMinutes(level);
}

/** The solution opens only after twice the hint time and one line naming where you are stuck. */
export function canOpenSolution(level: number, workingMinutes: number, stuckOn: string | undefined): { allowed: boolean; reasons: ("time" | "stuck-line")[] } {
  const reasons: ("time" | "stuck-line")[] = [];
  if (workingMinutes + 1e-9 < solutionUnlockMinutes(level)) reasons.push("time");
  if (!stuckOn || stuckOn.trim() === "") reasons.push("stuck-line");
  return { allowed: reasons.length === 0, reasons };
}

export const UNLOCK_SOLVES = 3;
export const UNLOCK_SCORE = 0.6;
export const PASS_SOLVES = 5;
export const PROOF_GATE_PROOFS = 4;
export const PROOF_GATE_GRADE = 8;
/** Levels at or above this need the proof gate. */
export const PROOF_GATE_LEVEL = 4;
/** The planner starts offering the gate proofs by name from this program week; the roadmap puts first proofs in week 3. */
export const PROOF_ROUTE_WEEK = 3;
/** Through this week the planner prefers a hinted Putnam problem among those that fit the band equally. */
export const EARLY_WEEKS = 8;

export const RESOLVE_DAYS = 14;
export const PARKED_DAYS = 7;
export const TECHNIQUE_REPEAT_DAYS = 3;

export const FRONTIER_BAND = { min: 0.55, max: 0.75, target: 0.65 } as const;
export const STRETCH_BAND = { min: 0.35, max: 0.5, target: 0.425 } as const;

export const MAX_RECALL_CARDS_PER_DAY = 10;
export const SESSION_MINUTES = 90;
export const SESSION_START_WEEK = 8;
/** Resolved week-1 problems that complete the week-8 then-versus-now milestone. */
export const WEEK8_RESOLVE_NEED = 6;
export const TRICK_MILESTONES = [10, 25, 50, 100] as const;

/** Tracks with no AMC or AIME practice before level 3: placement lifts their rating to the middle of the start node's window. */
export const CALIBRATED_TRACKS = ["analysis", "linear-algebra"] as const;

/** Rating window each level's problems may sit in (the prior is editable per problem inside it). */
export const LEVEL_RATING_WINDOW: Record<Level, readonly [number, number]> = {
  1: [1075, 1300],
  2: [1300, 1600],
  3: [1600, 1825],
  4: [1825, 2000],
  5: [2000, 2150],
  6: [2150, 2300],
};

export function priorRating(difficulty: number): number {
  return PRIOR_BASE + PRIOR_PER_DIFFICULTY * (difficulty - 1);
}

export function expectedScore(you: number, problem: number): number {
  return 1 / (1 + 10 ** ((problem - you) / ELO_SCALE));
}

/** Minutes a problem is planned for, by level. */
export const problemMinutes = (level: number): number => (level <= 2 ? 20 : level === 3 ? 30 : 45);

// ---------- technique graph (PUT-5 K1-K6) ----------

/** Consecutive successful attempts on problems using a technique that master it (the lesson rule). */
export const MASTERY_STREAK = 2;
/** A lesson offers at most this many ladder.apply problems. */
export const LESSON_MAX_PROBLEMS = 5;
export const LESSON_MINUTES = 10;
export const LESSON_PROBLEM_MINUTES = 8;
/** Technique reviews fill at most this many minutes a day, 3 minutes each. */
export const SKILL_REVIEW_MAX_MINUTES = 15;
export const SKILL_REVIEW_MINUTES = 3;
/** Implicit credit: a prerequisite at graph depth d gets score x 0.5^d; a card due inside the window is pushed out. */
export const IMPLICIT_FACTOR = 0.5;
export const IMPLICIT_PUSH_MIN = 0.3;
export const IMPLICIT_WINDOW_DAYS = 7;
/** A technique mastered by placement is first reviewed after 7 days, and a prerequisite it credited after 14. */
export const PLACEMENT_REVIEW_DAYS = 7;
export const PLACEMENT_PREREQ_REVIEW_DAYS = 14;
/** A quiz is due after this much XP since the previous quiz; it holds 4-5 problems. */
export const QUIZ_XP = 150;
export const QUIZ_MIN_PROBLEMS = 4;
export const QUIZ_MAX_PROBLEMS = 5;
export const QUIZ_PROBLEM_MINUTES = 5;
/** XP counts working minutes up to 1.5x the planned minutes. */
export const XP_CAP_FACTOR = 1.5;
export const XP_NO_JOURNAL_SHARE = 0.5;
/** Share of a flashcard minute earned by each recall rating (Again, Hard, Good, Easy). */
export const REVIEW_XP_SCORE = { 1: 0.25, 2: 0.5, 3: 0.75, 4: 1 } as const;
