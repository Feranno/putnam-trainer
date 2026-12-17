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

/** Levels 1-9 sit on the AoPS difficulty scale: level n is AoPS difficulty n. */
export const LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
export type Level = (typeof LEVELS)[number];

export const SOURCES = ["putnam", "aime", "amc8", "amc10", "amc12", "lerma", "loh26", "loh12", "axler", "zhao", "chen", "aops2", "omar", "own", "retired"] as const;
export type Source = (typeof SOURCES)[number];

/** Problem-id prefix each source's ids must start with. */
export const SOURCE_PREFIX: Record<Source, string> = {
  putnam: "putnam-",
  aime: "aime-",
  amc8: "amc8-",
  amc10: "amc10",
  amc12: "amc12",
  lerma: "lerma-",
  loh26: "loh26-",
  loh12: "loh12-",
  axler: "axler-",
  zhao: "zhao-",
  chen: "chen-",
  aops2: "aops2-",
  omar: "omar-",
  own: "own-",
  retired: "",
};

export const MISS_TYPES = ["knowledge", "recognition", "execution", "triage"] as const;
export type MissType = (typeof MISS_TYPES)[number];

/** Rating a player or problem has at AoPS difficulty 1. */
export const PRIOR_BASE = 1000;
export const PRIOR_PER_DIFFICULTY = 150;

/**
 * Rating a track starts at for a learner with contest experience ("some"), and for a log that never answered the
 * experience question: the AIME-level start the placement packet is built for. settings.startRatings overrides it per track.
 */
export const DEFAULT_START_RATING = 1300;
/** Rating a track starts at for a learner who has never solved contest problems: the centre of level 1's window. */
export const BEGINNER_START_RATING = 1000;
export const EXPERIENCES = ["none", "some"] as const;
export type Experience = (typeof EXPERIENCES)[number];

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

/** Minutes of working time before hint H1-H3 unlock: 10 at L1-L3, 15 at L4-L6, 30 at L7-L9. */
export function hintUnlockMinutes(level: number): number {
  return level <= 3 ? 10 : level <= 6 ? 15 : 30;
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
/** The grades a written proof is given, as Putnam graders give them; the log still accepts 0-10 so old logs replay. */
export const PROOF_GRADES = [0, 1, 2, 8, 9, 10] as const;
/** Which grade counts when a proof has both a self-grade and Claude's review (PUT-41 grade_rule; the captain chose the lower of the two). */
export type GradeRule = "lower" | "claude" | "self";
export const GRADE_RULE: GradeRule = "lower";
/** The grade that counts for a proof: the self-grade alone with no review, otherwise as the rule says. */
export function countedGrade(self: number | undefined, review: number | undefined, rule: GradeRule = GRADE_RULE): number | undefined {
  if (self === undefined || review === undefined) return self;
  return rule === "claude" ? review : rule === "self" ? self : Math.min(self, review);
}
/** The reviews a day the local server allows. */
export const REVIEW_DAILY_LIMIT = 10;
/** A written proof counts as a solve from this grade up; answer problems keep the UNLOCK_SCORE line. */
export const PROOF_SOLVE_GRADE = 8;
/** Levels at or above this need the proof gate. */
export const PROOF_GATE_LEVEL = 7;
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
export const SESSION_MINUTES = 180;
export const SESSION_START_WEEK = 8;
/** Resolved week-1 problems that complete the week-8 then-versus-now milestone. */
export const WEEK8_RESOLVE_NEED = 6;
export const TRICK_MILESTONES = [10, 25, 50, 100] as const;

/** Tracks with no AMC or AIME practice below level 5: they start at level 5 and their rating is lifted when it opens. */
export const CALIBRATED_TRACKS = ["analysis", "linear-algebra"] as const;
/** The first level of the calibrated tracks, and the rating the lift brings them to (AoPS difficulty 5). */
export const CALIBRATED_FIRST_LEVEL = 5;
export const CALIBRATED_LIFT_RATING = 1600;
export const CORE_TRACKS = ["algebra", "number-theory", "combinatorics", "geometry"] as const;

/**
 * The rating window of level n runs 150 points around AoPS difficulty n: 925-1075 at level 1 up to 2125-2275 at level 9.
 * Neighbouring windows share an edge, so a prior on an edge is accepted at either level.
 */
export const levelWindow = (level: number): readonly [number, number] => [925 + 150 * (level - 1), 1075 + 150 * (level - 1)];
export const LEVEL_RATING_WINDOW = Object.fromEntries(LEVELS.map((l) => [l, levelWindow(l)])) as Record<Level, readonly [number, number]>;
/** A level passes when the track's rating reaches the top of its window (and five solves are in). */
export const levelPassRating = (level: number): number => levelWindow(level)[1];
/** The level whose window holds a rating; an edge belongs to the level above it, and ratings outside 925-2275 have none. */
export function levelOfRating(rating: number): Level | undefined {
  if (rating < 925 || rating > 2275) return undefined;
  return Math.min(9, Math.floor((rating - 925) / 150) + 1) as Level;
}

/** Ranks, lowest first. Each is earned by one exam and opens the level after the exam's own: L2, L4, L6, L8. */
export const HATS = ["genin", "chunin", "jonin", "kage"] as const;
export type Hat = (typeof HATS)[number];
export const HAT_NAME: Record<Hat, string> = { genin: "Genin", chunin: "Chūnin", jonin: "Jōnin", kage: "Kage" };
/** The level a hat opens; its node gate sits on that level. */
export const hatOpensLevel = (hat: Hat): Level => ((HATS.indexOf(hat) + 1) * 2) as Level;
/** A hat's exam passes at the floor of the level it opens: 1075, 1375, 1675, 1975. */
export const hatPassPerformance = (hat: Hat): number => levelWindow(hatOpensLevel(hat))[0];
/** The hat that gates a level, if any. */
export const hatForLevel = (level: number): Hat | undefined => HATS.find((h) => hatOpensLevel(h) === level);
/** Level a hat's eligibility is judged on: the one below the level it opens. */
export const hatEligibleLevel = (hat: Hat): Level => (hatOpensLevel(hat) - 1) as Level;
/** Genin, Chunin and Jonin need 3 of the 4 core tracks to pass the level; Kage needs 3 of all 6. */
export const HAT_TRACKS_NEEDED = 3;

export const CONTESTS = ["amc8", "amc12", "aime", "putnam"] as const;
export type Contest = (typeof CONTESTS)[number];
export const HAT_CONTEST: Record<Hat, Contest> = { genin: "amc8", chunin: "amc12", jonin: "aime", kage: "putnam" };
/** Problems on a paper, and the minutes of one sitting: a Putnam half is 180 minutes and a quarter 90. */
export const CONTEST_PROBLEMS: Record<Contest, number> = { amc8: 25, amc12: 25, aime: 15, putnam: 12 };
export const CONTEST_MINUTES: Record<Contest, number> = { amc8: 40, amc12: 75, aime: 180, putnam: 180 };
export const PUTNAM_QUARTER_MINUTES = 90;
/** A Putnam taken in sittings must start all of them within this many days of the paper being started. */
export const PUTNAM_SITTING_DAYS = 7;
/** Whole-paper minutes, which set how much XP an exam earns: a Putnam is two 180-minute halves. */
export const examTotalMinutes = (contest: Contest): number => (contest === "putnam" ? 2 * CONTEST_MINUTES.putnam : CONTEST_MINUTES[contest]);
export const EXAM_RETAKE_DAYS = 7;
/** Performance search range for an exam, on the same scale as ratings. */
export const PERFORMANCE_RANGE = [500, 3500] as const;

export function priorRating(difficulty: number): number {
  return PRIOR_BASE + PRIOR_PER_DIFFICULTY * (difficulty - 1);
}

export function expectedScore(you: number, problem: number): number {
  return 1 / (1 + 10 ** ((problem - you) / ELO_SCALE));
}

/** Minutes a problem is planned for, by level band: 20 at L1-L3, 30 at L4-L6, 45 at L7-L9. */
export const problemMinutes = (level: number): number => (level <= 3 ? 20 : level <= 6 ? 30 : 45);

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

// ---------- daily XP, course and focus levels ----------

export const DAILY_XP_MIN = 20;
export const DAILY_XP_MAX = 120;
export const DEFAULT_DAILY_XP = 45;
/** The day's XP a log that set weekly hours and never a daily goal gets: a sixth of the week's minutes, between 30 and 75. */
export const dailyShareOfWeek = (weeklyHours: number): number => Math.min(75, Math.max(30, Math.round((weeklyHours * 60) / 6)));
/** The daily goals the course estimate is also given at. */
export const GOAL_CHOICES = [30, 45, 60, 75] as const;
/** The days of recent XP a pace estimate averages. */
export const PACE_DAYS = 14;
/** Estimated XP to pass one node: 10 attempts at the planned minutes plus 25% for lessons, reviews and quizzes. */
export const nodeXp = (level: number): number => (level <= 3 ? 250 : level <= 6 ? 375 : 560);
/** Estimated XP of each hat's exam. */
export const HAT_EXAM_XP: Record<Hat, number> = { genin: 40, chunin: 75, jonin: 180, kage: 360 };
/** Level k of focus comes at 50 k (k + 1) total XP: 100, 300, 600. */
export const focusThreshold = (k: number): number => 50 * k * (k + 1);
