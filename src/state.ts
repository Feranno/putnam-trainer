import type { Card } from "ts-fsrs";
import type { Content, Problem } from "./content.ts";
import type { Day } from "./dates.ts";
import type { Experience, Hat, Level, MissType, Track } from "./rules.ts";
import type { SettingsPatch } from "./schema.ts";

export interface Issue {
  code:
    | "duplicate-id"
    | "unknown-problem"
    | "unknown-attempt"
    | "unknown-card"
    | "invalid-problem"
    | "attempt-already-finished"
    | "hint-too-early"
    | "hint-in-exam"
    | "exam-invalid"
    | "exam-attempt-outside-exam"
    | "solution-too-early"
    | "solution-without-stuck-line"
    | "proof-ungraded"
    | "problem-exists";
  message: string;
  eventId: string;
}

export interface RatingUpdate {
  track: Track;
  before: number;
  after: number;
  expected: number;
  k: number;
  score: number;
}

export interface AttemptRecord {
  id: string;
  problemId: string;
  mode: "learn" | "placement" | "session" | "resolve" | "review" | "exam";
  /** The placement packet that was open when this attempt started, if it counts toward placement. */
  packetId?: string;
  startedAt: string;
  finishedAt?: string;
  outcome?: "solved" | "partial" | "read-solution" | "parked";
  /** Deepest hint revealed so far: 0 means none. */
  hints: 0 | 1 | 2 | 3;
  /** Working minutes at each hint reveal, so unlock times can be audited. */
  hintAtMinutes: Partial<Record<1 | 2 | 3, number>>;
  /** Working minutes until the player marked their first idea. */
  firstIdeaMinutes?: number;
  /** Working minutes: time spent paused is excluded. */
  minutes?: number;
  reportedMinutes?: number;
  selfGrade?: number;
  /** Claude's review of the proof, when one arrived (even after the attempt finished). */
  review?: { grade: number; verdict: string; firstGap?: { quote: string; why: string }; missing: string[]; model: string; version: number; at: string };
  /** The grade that counts: the self-grade, or the rule's choice between it and Claude's. */
  grade?: number;
  missType?: MissType;
  stuckOn?: string;
  score?: number;
  /** An exam attempt finished after its sitting's time ran out; it scores 0. */
  late?: boolean;
  /** What the attempt was for, which sets how it earns XP: a lesson problem, a review problem, a quiz problem or any other. */
  activity: "problem" | "lesson" | "review" | "quiz" | "exam";
  /** When its journal was saved, if it was. */
  journalAt?: string;
  updates: RatingUpdate[];
  /** Working-clock bookkeeping, ms: accumulated work and the start of the open segment (null while paused). */
  workedMs: number;
  workStartedMs: number | null;
}

export interface TrackRating {
  rating: number;
  attempts: number;
}

export interface RatingPoint {
  track: Track;
  at: string;
  rating: number;
  /** Absent for the calibration that follows placement. */
  attemptId?: string;
}

export interface NodeState {
  track: Track;
  level: Level;
  status: "absent" | "locked" | "unlocked" | "passed";
  /** Distinct problems in this node solved with a score of 0.6 or more. */
  solves: number;
  blockedBy?: "left-node" | "proof-gate" | "hat" | "core-level-5";
  unlockedAt?: string;
  passedAt?: string;
  threshold: number;
}

export interface PlacementState {
  packetId?: string;
  problemIds: string[];
  /** Problems picked from a prerequisite after a miss; they count as part of the placement. */
  probeIds: string[];
  done: boolean;
  results: { problemId: string; attemptId?: string; score?: number }[];
  /** Per track the highest level the placement showed you can already work at. */
  startNodes: Record<Track, Level>;
}

export interface RecallCard {
  id: string;
  kind: "first-move" | "technique";
  problemId?: string;
  techniqueId?: string;
  prompt: string;
  answer: string;
  fsrs: Card;
  dueDay: Day;
  reviews: number;
}

export interface ResolveDue {
  problemId: string;
  dueDay: Day;
  fromAttempt: string;
}

export interface ParkedProblem {
  problemId: string;
  since: Day;
  returnOn: Day;
}

export interface Followup {
  id: string;
  kind: "knowledge" | "rewrite" | "timed-packet" | "quiz-miss";
  problemId: string | null;
  techniqueIds: string[];
  dueDay: Day;
  fromAttempt: string;
}

export type SkillStatus = "locked" | "ready" | "learning" | "mastered";

/** Where one technique stands: its place in the prerequisite graph and its memory (the technique recall card). */
export interface Skill {
  status: SkillStatus;
  /** The technique's recall card, once it has one. */
  cardId: string | null;
  /** When the card is next due. */
  dueDay: Day | null;
  /** The last day an attempt on a problem using it, directly or as a prerequisite, was finished. */
  lastSeen: Day | null;
  /** Credit earned as a prerequisite of techniques you used: the sum of score x 0.5^depth. */
  implicitCredit: number;
  /** Attempts on problems using it, finished with a score. */
  uses: number;
  /** Consecutive successful attempts using it; two master it. */
  streak: number;
  /** The first day an attempt used it: a lesson taught that day. */
  taughtDay: Day | null;
  masteredAt?: string;
  /** Set by placement: 0 for the technique of a solved problem, deeper for the prerequisites it credited. */
  placedDepth?: number;
}

export interface QuizRecord {
  packetId: string;
  startedAt: string;
  finishedAt?: string;
  problemIds: string[];
  /** Per technique of the quiz problems, from finished attempts: passed as a solve (a proof needs grade 8 or more, an answer a score of 0.6 or more), no hint. */
  results: { techniqueId: string; passed: boolean }[];
}

export interface ReviewLogEntry {
  cardId: string;
  at: string;
  rating: 1 | 2 | 3 | 4;
}

export interface Trick {
  tag: string;
  firstProblemId: string;
  firstAt: string;
  count: number;
  explainIt: string;
  keyLemma: string;
}

export interface Milestone {
  id: string;
  label: string;
  achievedAt?: string;
  have: number;
  need: number;
}

export interface ResolveComparison {
  problemId: string;
  thenMinutes: number;
  nowMinutes: number;
  thenAttemptId: string;
  nowAttemptId: string;
}

export interface ExamResult {
  /** Points scored: 1 per correct answer, a proof's self-grade over 10, 0 for anything else or late work. */
  score: number;
  max: number;
  /** The rating at which the expected score on the paper's priors equals the score. */
  performance: number;
  passed: boolean;
}

export interface PacketRecord {
  id: string;
  kind: "placement" | "session" | "timed" | "practice" | "exam";
  problemIds: string[];
  startedAt: string;
  finishedAt?: string;
  minutes?: number;
  /** Exam packets only. */
  hat?: Hat;
  paperId?: string;
  result?: ExamResult;
}

/** A hat earned by a passed exam. Nothing else writes it. */
export interface Rank {
  hat: Hat;
  earnedAt: string;
  packetId: string;
  performance: number;
}

export interface ProofGate {
  have: number;
  need: number;
  open: boolean;
  /** Distinct proof problems: the best grade on any finished written attempt, and on completed solves only. */
  /** `best` is the top grade on any proof attempt; `completed` and `bestSolved` follow finished-as-solved attempts only. */
  grades: { problemId: string; best: number; completed: boolean; bestSolved: number }[];
}

export interface Settings {
  weeklyHours: number;
  /** Absent until the learner answers whether they have solved contest problems before. */
  experience?: Experience;
  /** XP goal per day, 20-120. A log that set weeklyHours and never a goal gets that week's daily share. */
  dailyXpGoal: number;
  trackFocus: Track[];
  /** 0 is Monday and 6 is Sunday. */
  sessionDay: number;
  startRatings: Partial<Record<Track, number>>;
}

export interface State {
  content: Content;
  /** Content problems plus those added through problem.added. */
  catalog: Record<string, Problem>;
  startDay?: Day;
  lastEventAt?: string;
  settings: Settings;
  ratings: Record<Track, TrackRating>;
  ratingHistory: RatingPoint[];
  attempts: Record<string, AttemptRecord>;
  attemptOrder: string[];
  /** Attempt ids per problem, oldest first. */
  byProblem: Record<string, string[]>;
  nodes: NodeState[];
  /** Best score of each problem solved with a score of 0.6 or more; these are the node solves. */
  solved: Record<string, number>;
  /** Distinct Putnam problems tried and solved, kept as the log is replayed. */
  putnam: { tried: string[]; solved: string[] };
  proofGate: ProofGate;
  /** Hats, in the order earned. Only a passed exam writes this. */
  ranks: Rank[];
  placement: PlacementState;
  cards: Record<string, RecallCard>;
  resolveQueue: ResolveDue[];
  parked: ParkedProblem[];
  followups: Followup[];
  tricks: Trick[];
  milestones: Milestone[];
  resolveComparisons: ResolveComparison[];
  packets: Record<string, PacketRecord>;
  /** Every technique in the content, by id. */
  skills: Record<string, Skill>;
  /** Quiz packets (ids start with "quiz-"), oldest first. */
  quizzes: QuizRecord[];
  reviewLog: ReviewLogEntry[];
  /** The session packet replay tags attempts for until it finishes; kept in the state so a copy plans the same session. */
  openSessionId?: string;
  issues: Issue[];
}
