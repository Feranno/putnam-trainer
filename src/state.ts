import type { Card } from "ts-fsrs";
import type { Content, Problem } from "./content.ts";
import type { Day } from "./dates.ts";
import type { Level, MissType, Track } from "./rules.ts";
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
  mode: "learn" | "placement" | "session" | "resolve" | "review";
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
  missType?: MissType;
  stuckOn?: string;
  score?: number;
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
  blockedBy?: "left-node" | "proof-gate";
  unlockedAt?: string;
  passedAt?: string;
  threshold: number;
}

export interface PlacementState {
  packetId?: string;
  problemIds: string[];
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
  kind: "knowledge" | "rewrite" | "timed-packet";
  problemId: string | null;
  techniqueIds: string[];
  dueDay: Day;
  fromAttempt: string;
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

export interface PacketRecord {
  id: string;
  kind: "placement" | "session" | "timed" | "practice";
  problemIds: string[];
  startedAt: string;
  finishedAt?: string;
  minutes?: number;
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
  placement: PlacementState;
  cards: Record<string, RecallCard>;
  resolveQueue: ResolveDue[];
  parked: ParkedProblem[];
  followups: Followup[];
  tricks: Trick[];
  milestones: Milestone[];
  resolveComparisons: ResolveComparison[];
  packets: Record<string, PacketRecord>;
  /** The session packet replay tags attempts for until it finishes; kept in the state so a copy plans the same session. */
  openSessionId?: string;
  issues: Issue[];
}
