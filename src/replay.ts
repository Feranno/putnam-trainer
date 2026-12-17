import { type Grade } from "ts-fsrs";
import { hasGraph } from "./graph.ts";
import { addCard, scheduler } from "./cards.ts";
import { nextPlacementProblem } from "./placement.ts";
import { creditAttempt, emptySkills, evaluateSkills, offerable, placeSolved, lockReason, problemReached, techniqueCardId } from "./skills.ts";
import { checkProblem, nodeKey, resolveProblem, ABSENT_NODES, type Content, type Problem } from "./content.ts";
import { examOffer, examOnTime, examPerformance, examProblemScore, paperOf } from "./exams.ts";
import { addDays, dayAtOffset, dayOf, daysBetween, offsetMinutes } from "./dates.ts";
import {
  BEGINNER_START_RATING,
  CALIBRATED_FIRST_LEVEL,
  CALIBRATED_LIFT_RATING,
  CALIBRATED_TRACKS,
  CORE_TRACKS,
  DEFAULT_DAILY_XP,
  DEFAULT_START_RATING,
  HINT_SCORE,
  dailyShareOfWeek,
  hatForLevel,
  levelOfRating,
  levelWindow,
  hatPassPerformance,
  levelPassRating,
  LEVELS,
  SESSION_START_WEEK,
  PARKED_DAYS,
  PARTIAL_FACTOR,
  PASS_SOLVES,
  PROOF_GATE_GRADE,
  PROOF_SOLVE_GRADE,
  countedGrade,
  PROOF_GATE_LEVEL,
  PROOF_GATE_PROOFS,
  READ_SOLUTION_SCORE,
  RESOLVE_DAYS,
  TRACKS,
  TRICK_MILESTONES,
  UNLOCK_SCORE,
  UNLOCK_SOLVES,
  WEEK8_RESOLVE_NEED,
  canOpenSolution,
  canRevealHint,
  hintUnlockMinutes,
  expectedScore,
  kFactor,
  solutionUnlockMinutes,
  type Level,
  type Track,
} from "./rules.ts";
import type { AttemptEvent, EventOf } from "./schema.ts";
import type {
  AttemptRecord,
  Issue,
  Milestone,
  NodeState,
  RatingUpdate,
  PacketRecord,
  QuizRecord,
  RecallCard,
  Settings,
  State,
} from "./state.ts";

export const DEFAULT_SETTINGS: Settings = { weeklyHours: 7, dailyXpGoal: DEFAULT_DAILY_XP, trackFocus: [], sessionDay: 5, startRatings: {} };


export function workingMinutes(a: AttemptRecord, atMs: number): number {
  const open = a.workStartedMs === null ? 0 : atMs - a.workStartedMs;
  return (a.workedMs + open) / 60_000;
}

export function scoreOf(
  problem: Problem,
  outcome: "solved" | "partial" | "read-solution",
  hints: 0 | 1 | 2 | 3,
  selfGrade: number | undefined,
): number {
  if (outcome === "read-solution") return READ_SOLUTION_SCORE;
  if (problem.kind === "proof" && selfGrade !== undefined) return selfGrade / 10;
  const full = HINT_SCORE[hints];
  return outcome === "partial" ? full * PARTIAL_FACTOR : full;
}

/** A completed solve: finished as solved, and for a proof graded PROOF_SOLVE_GRADE (8) or more. */
export function isSolve(a: AttemptRecord, p: Problem): boolean {
  return a.outcome === "solved" && a.score !== undefined && (p.kind === "answer" || a.score >= PROOF_SOLVE_GRADE / 10);
}

/** The recorded outcome, with a note when a proof was recorded as solved but its grade is under the solve line, so history does not show it as a solve. */
export function outcomeLabel(a: AttemptRecord, p: Problem | undefined): string {
  const outcome = a.outcome ?? "finished";
  if (p?.kind !== "proof" || a.outcome !== "solved" || isSolve(a, p)) return outcome;
  return `${outcome}, ${a.grade === undefined ? "no grade" : `graded ${a.grade}`}: not counted as a solve`;
}

/** Dictionaries keyed by ids from the log have no prototype, so an id like "constructor" is just a key. */
const dict = <T>(): Record<string, T> => Object.create(null) as Record<string, T>;

export const normalizeTag = (t: string): string => t.trim().toLowerCase().replace(/\s+/g, " ");

function firstPresentLevel(track: Track, nodes: NodeState[]): Level {
  return nodes.find((n) => n.track === track && n.status !== "absent")?.level ?? 1;
}

export function emptyState(content: Content): State {
  const nodes: NodeState[] = [];
  for (const track of TRACKS) {
    for (const level of LEVELS) {
      const threshold = levelPassRating(level);
      const absent = ABSENT_NODES.has(nodeKey(track, level));
      nodes.push({ track, level, status: absent ? "absent" : "locked", solves: 0, threshold });
    }
  }
  const startNodes = defaultStartNodes(nodes);
  const ratings = Object.fromEntries(TRACKS.map((t) => [t, { rating: DEFAULT_START_RATING, attempts: 0 }])) as State["ratings"];
  return {
    content,
    catalog: Object.assign(dict<Problem>(), Object.fromEntries(content.problems.map((p) => [p.id, p]))),
    settings: { ...DEFAULT_SETTINGS, trackFocus: [], startRatings: {} },
    ratings,
    ratingHistory: [],
    attempts: dict(),
    attemptOrder: [],
    byProblem: dict(),
    nodes,
    solved: dict(),
    putnam: { tried: [], solved: [] },
    proofGate: { have: 0, need: PROOF_GATE_PROOFS, open: false, grades: [] },
    ranks: [],
    placement: { problemIds: [], probeIds: [], done: false, results: [], startNodes },
    cards: dict(),
    resolveQueue: [],
    parked: [],
    followups: [],
    tricks: [],
    milestones: [],
    resolveComparisons: [],
    packets: dict(),
    skills: emptySkills(content.techniques.map((t) => t.id)),
    quizzes: [],
    reviewLog: [],
    issues: [],
  };
}

/** Rebuilds all state from the attempt log. Pure and deterministic: no clock, no randomness. */
export function replay(events: readonly AttemptEvent[], content: Content): State {
  const s = emptyState(content);
  const ordered = events
    .map((e, i) => ({ e, i, t: Date.parse(e.at) }))
    .sort((a, b) => a.t - b.t || a.i - b.i)
    .map((x) => x.e);
  const seen = new Set<string>();
  // A review can arrive after its attempt finished, so every review is read first and the counted grade is the same whenever it landed.
  const reviews = new Map<string, EventOf<"proof.reviewed">>();
  for (const e of ordered) if (e.type === "proof.reviewed") reviews.set(e.attemptId, e);
  reviewsOf.set(s, reviews);
  for (const e of ordered) {
    if (seen.has(e.id)) {
      issue(s, "duplicate-id", `event id ${e.id} appears more than once; the later copy is ignored`, e.id);
      continue;
    }
    seen.add(e.id);
    s.startDay ??= dayOf(e.at);
    s.lastEventAt = e.at;
    apply(s, e);
    evaluate(s, e.at);
  }
  if (s.milestones.length === 0) evaluate(s, "1970-01-01T00:00:00Z");
  return s;
}

const reviewsOf = new WeakMap<State, Map<string, EventOf<"proof.reviewed">>>();

function reviewRecord(e: EventOf<"proof.reviewed">): NonNullable<AttemptRecord["review"]> {
  return { grade: e.grade, verdict: e.verdict, ...(e.firstGap ? { firstGap: e.firstGap } : {}), missing: e.missing ?? [], model: e.model, version: e.version, at: e.at };
}

function onProofReviewed(s: State, e: EventOf<"proof.reviewed">): void {
  const a = s.attempts[e.attemptId];
  if (a) a.review = reviewRecord(e);
}

function issue(s: State, code: Issue["code"], message: string, eventId: string): void {
  s.issues.push({ code, message, eventId });
}

function apply(s: State, e: AttemptEvent): void {
  switch (e.type) {
    case "attempt.started":
      return onStart(s, e);
    case "attempt.paused":
      return onPause(s, e);
    case "attempt.resumed":
      return onResume(s, e);
    case "idea.marked":
      return onIdea(s, e);
    case "hint.revealed":
      return onHint(s, e);
    case "attempt.finished":
      return onFinish(s, e);
    case "journal.saved":
      return onJournal(s, e);
    case "review.graded":
      return onReview(s, e);
    case "packet.started":
      return onPacketStart(s, e);
    case "packet.finished":
      return onPacketFinish(s, e);
    case "problem.added":
      return onProblemAdded(s, e);
    case "proof.reviewed":
      return onProofReviewed(s, e);
    case "settings.changed":
      return onSettings(s, e);
  }
}

function openAttempt(s: State, e: { id: string; attemptId: string }): AttemptRecord | undefined {
  const a = s.attempts[e.attemptId];
  if (!a) {
    issue(s, "unknown-attempt", `no attempt ${e.attemptId}`, e.id);
    return undefined;
  }
  if (a.finishedAt) {
    issue(s, "attempt-already-finished", `attempt ${e.attemptId} already finished`, e.id);
    return undefined;
  }
  return a;
}

function onStart(s: State, e: EventOf<"attempt.started">): void {
  const problem = s.catalog[e.problemId];
  if (!problem) return issue(s, "unknown-problem", `no problem ${e.problemId}`, e.id);
  if (s.attempts[e.id]) return;
  // Exam problems exist only for their exam, and an exam attempt needs the open exam packet that holds its problem.
  const exam = Object.values(s.packets).find((p) => p.kind === "exam" && p.finishedAt === undefined);
  // A practice attempt made before any exam packet holds the problem is history from a catalog where it was ordinary practice, and keeps its credit.
  const examHolds = Object.values(s.packets).some((p) => p.kind === "exam" && p.problemIds.includes(e.problemId));
  if (problem.exam && e.mode !== "exam" && examHolds) return issue(s, "exam-attempt-outside-exam", `${e.problemId} is an exam problem and can only be attempted in an exam`, e.id);
  if (e.mode === "exam" && !(exam && exam.problemIds.includes(e.problemId))) return issue(s, "exam-attempt-outside-exam", `no open exam holds ${e.problemId}`, e.id);
  // An exam problem takes one answer: a second attempt, even one started before the first finishes, would let a revealed key be guessed until right.
  if (e.mode === "exam" && exam && (s.byProblem[e.problemId] ?? []).some((id) => s.attempts[id]?.packetId === exam.id)) {
    return issue(s, "exam-invalid", `${e.problemId} already has an attempt in exam ${exam.id}`, e.id);
  }
  const rec: AttemptRecord = {
    id: e.id,
    problemId: e.problemId,
    mode: e.mode,
    startedAt: e.at,
    hints: 0,
    hintAtMinutes: {},
    activity: "problem",
    updates: [],
    workedMs: 0,
    workStartedMs: Date.parse(e.at),
  };
  // Only an attempt begun while the placement packet is open, on one of its problems, counts toward placement.
  const pl = s.placement;
  if (e.mode === "placement" && pl.packetId && !pl.done) {
    if (pl.problemIds.includes(e.problemId) || pl.probeIds.includes(e.problemId)) rec.packetId = pl.packetId;
    else if (nextPlacementProblem(s)?.id === e.problemId) {
      pl.probeIds.push(e.problemId);
      rec.packetId = pl.packetId;
    }
  }
  // Only a session-mode attempt on a problem of the open session belongs to it, whatever its time offset; learn-mode
  // practice and placement attempts of the same problem keep their own ownership.
  const open = s.openSessionId;
  if (e.mode === "session" && open && s.packets[open]?.problemIds.includes(e.problemId)) rec.packetId = open;
  // An attempt on a problem of the open quiz is quiz work; a review-mode one is review work; one on a ladder.apply problem
  // of a technique not yet mastered is a lesson problem. Quiz and review are checked first.
  const quiz = openQuiz(s);
  if (quiz && quiz.problemIds.includes(e.problemId) && e.mode !== "session" && e.mode !== "placement") {
    rec.packetId = quiz.packetId;
    rec.activity = "quiz";
  } else if (e.mode === "review") rec.activity = "review";
  else if (problem.techniques.some((t) => s.skills[t] && s.skills[t].status !== "mastered" && s.content.techniques.find((x) => x.id === t)?.ladder.apply.includes(problem.id))) rec.activity = "lesson";
  if (e.mode === "exam" && exam) {
    rec.packetId = exam.id;
    rec.activity = "exam";
  }
  s.attempts[e.id] = rec;
  s.attemptOrder.push(e.id);
  (s.byProblem[e.problemId] ??= []).push(e.id);
  if (e.mode === "exam") return;
  if (problem.source === "putnam" && !s.putnam.tried.includes(problem.id)) s.putnam.tried.push(problem.id);
  // Starting a problem again answers a due re-solve, a parked return and a pending rewrite.
  s.resolveQueue = s.resolveQueue.filter((r) => r.problemId !== e.problemId);
  s.parked = s.parked.filter((p) => p.problemId !== e.problemId);
  s.followups = s.followups.filter((f) => !(f.kind === "rewrite" && f.problemId === e.problemId));
  // A knowledge follow-up with no ladder problem has nothing to attempt, so it lapses the day after it was due.
  s.followups = s.followups.filter((f) => !(f.kind === "knowledge" && (f.problemId === e.problemId || (f.problemId === null && dayOf(e.at) > f.dueDay))));
}

function onPause(s: State, e: EventOf<"attempt.paused">): void {
  const a = openAttempt(s, e);
  if (!a || a.workStartedMs === null) return;
  a.workedMs += Date.parse(e.at) - a.workStartedMs;
  a.workStartedMs = null;
}

function onResume(s: State, e: EventOf<"attempt.resumed">): void {
  const a = openAttempt(s, e);
  if (a && a.workStartedMs === null) a.workStartedMs = Date.parse(e.at);
}

function onIdea(s: State, e: EventOf<"idea.marked">): void {
  const a = openAttempt(s, e);
  if (a && a.firstIdeaMinutes === undefined) a.firstIdeaMinutes = workingMinutes(a, Date.parse(e.at));
}

function onHint(s: State, e: EventOf<"hint.revealed">): void {
  const a = openAttempt(s, e);
  if (!a) return;
  if (a.mode === "exam") return issue(s, "hint-in-exam", `hint ${e.level} asked during an exam; hints are not offered there`, e.id);
  const minutes = workingMinutes(a, Date.parse(e.at));
  const level = s.catalog[a.problemId]?.level ?? 1;
  if (!canRevealHint(level, minutes)) {
    issue(s, "hint-too-early", `hint ${e.level} opened after ${minutes.toFixed(1)} working minutes; level ${level} unlocks at ${hintUnlockMinutes(level)}`, e.id);
  }
  a.hintAtMinutes[e.level] ??= minutes;
  if (e.level > a.hints) a.hints = e.level;
}

function onFinish(s: State, e: EventOf<"attempt.finished">): void {
  const a = openAttempt(s, e);
  if (!a) return;
  const problem = s.catalog[a.problemId];
  if (!problem) return;
  const finishMs = Date.parse(e.at);
  const rev = problem.kind === "proof" ? reviewsOf.get(s)?.get(a.id) : undefined;
  if (rev) a.review = reviewRecord(rev);
  // The counted grade follows the grade rule; for a proof the grade sets the outcome, so a review that moves it moves the outcome too.
  const grade = e.outcome === "read-solution" ? e.selfGrade : countedGrade(e.selfGrade, rev?.grade);
  const outcome = grade !== undefined && grade !== e.selfGrade && (e.outcome === "solved" || e.outcome === "partial") ? (grade >= PROOF_SOLVE_GRADE ? "solved" : "partial") : e.outcome;
  if (grade !== undefined) a.grade = grade;
  a.finishedAt = e.at;
  a.outcome = outcome;
  a.minutes = workingMinutes(a, finishMs);
  a.workedMs = a.minutes * 60_000;
  a.workStartedMs = null;
  if (e.minutes !== undefined) a.reportedMinutes = e.minutes;
  if (e.selfGrade !== undefined) a.selfGrade = e.selfGrade;
  if (e.missType) a.missType = e.missType;
  if (e.stuckOn) a.stuckOn = e.stuckOn;
  const day = dayOf(e.at);

  if (a.mode === "exam") return finishExamAttempt(s, a, problem, e, grade, outcome);

  if (outcome === "parked") {
    if (offerable(problem)) s.parked.push({ problemId: a.problemId, since: day, returnOn: addDays(day, PARKED_DAYS) });
    return;
  }

  if (outcome === "read-solution") {
    // The log is the record of what happened, so an early or unexplained look is reported, not erased.
    const open = canOpenSolution(problem.level, a.minutes, e.stuckOn);
    if (open.reasons.includes("time")) issue(s, "solution-too-early", `solution opened after ${a.minutes.toFixed(1)} working minutes; level ${problem.level} unlocks at ${solutionUnlockMinutes(problem.level)}`, e.id);
    if (open.reasons.includes("stuck-line")) issue(s, "solution-without-stuck-line", "solution opened without naming where you were stuck", e.id);
  }

  // A written proof earns grading credit from its self-grade; without one only the credit is withheld, the follow-ups still happen.
  const graded = !(problem.kind === "proof" && grade === undefined && outcome !== "read-solution");
  if (!graded) issue(s, "proof-ungraded", `proof attempt ${a.id} has no self-grade, so it earns no rating or solve credit`, e.id);
  const score = graded ? scoreOf(problem, outcome, a.hints, grade) : undefined;
  if (score !== undefined) {
    a.score = score;
    applyRating(s, a, problem, score, e.at);
  }

  // A proof graded below the solve line, or never graded, is not a clean solve, so its re-solve stays due even when it was recorded as solved.
  const cleanSolve = a.hints === 0 && isSolve(a, problem);
  if (cleanSolve) {
    s.resolveQueue = s.resolveQueue.filter((r) => r.problemId !== a.problemId);
  } else if (offerable(problem)) {
    s.resolveQueue.push({ problemId: a.problemId, dueDay: addDays(day, RESOLVE_DAYS), fromAttempt: a.id });
  }

  if (score !== undefined) {
    creditAttempt(s, problem, score, dayOf(a.startedAt), e.at);
    clearQuizMisses(s, problem.techniques);
    if (a.activity === "quiz" && a.packetId) recordQuizAttempt(s, a, problem, score);
  }

  // A card this attempt creates (a recognition miss) is first asked tomorrow, so the attempt does not review it.
  if (e.missType) missResponse(s, a, problem, e.missType, day, e.at);

  if (score !== undefined && a.packetId !== undefined && a.packetId === s.placement.packetId && !s.placement.done) {
    const rest = s.placement.results.filter((r) => r.problemId !== a.problemId);
    rest.push({ problemId: a.problemId, attemptId: a.id, score });
    s.placement.results = rest;
    s.placement.startNodes = startNodesFrom(s);
    if (isSolve(a, problem) && score >= UNLOCK_SCORE) placeSolved(s, problem);
  }

  if (isSolve(a, problem)) {
    if (problem.source === "putnam" && !s.putnam.solved.includes(problem.id)) s.putnam.solved.push(problem.id);
    if (score !== undefined && score >= UNLOCK_SCORE) countSolve(s, problem, score);
  }
  if (problem.kind === "proof" && grade !== undefined && outcome !== "read-solution") updateGate(s, problem.id, grade, outcome === "solved");
  if (a.mode === "resolve") recordComparison(s, a, problem);
}

function applyRating(s: State, a: AttemptRecord, problem: Problem, score: number, at: string): void {
  for (const track of problem.tracks) {
    const t = s.ratings[track];
    const expected = expectedScore(t.rating, problem.rating);
    const k = kFactor(t.attempts);
    const before = t.rating;
    t.rating = before + k * (score - expected);
    t.attempts++;
    const update: RatingUpdate = { track, before, after: t.rating, expected, k, score };
    a.updates.push(update);
    s.ratingHistory.push({ track, at, rating: t.rating, attemptId: a.id });
  }
}

/**
 * An exam attempt moves the track ratings like any scored attempt and nothing else: no solve credit, technique credit,
 * follow-up or Putnam tally, because exam problems never enter practice.
 */
function finishExamAttempt(s: State, a: AttemptRecord, problem: Problem, e: EventOf<"attempt.finished">, grade: number | undefined, outcome: EventOf<"attempt.finished">["outcome"]): void {
  const packet = a.packetId ? s.packets[a.packetId] : undefined;
  const late = packet ? !examOnTime(s, packet, a, Date.parse(e.at)) : false;
  if (late) a.late = true;
  const score = examProblemScore(problem, outcome, grade, late);
  a.score = score;
  applyRating(s, a, problem, score, e.at);
}

/** A problem counts once toward each of its nodes, the first time any attempt on it is a solve scoring 0.6 or more. */
function countSolve(s: State, p: Problem, score: number): void {
  const had = s.solved[p.id] !== undefined;
  s.solved[p.id] = Math.max(s.solved[p.id] ?? 0, score);
  if (had) return;
  for (const t of p.tracks) {
    const n = s.nodes.find((x) => x.track === t && x.level === p.level);
    if (n) n.solves++;
  }
}

/** Counts kept beside the state so each source event updates them in place instead of rescanning history. */
const tallies = new WeakMap<State, { gradeOf: Record<string, State["proofGate"]["grades"][number]>; sessions: number }>();
const tallyOf = (s: State): { gradeOf: Record<string, State["proofGate"]["grades"][number]>; sessions: number } => {
  let t = tallies.get(s);
  if (!t) tallies.set(s, (t = { gradeOf: dict(), sessions: 0 }));
  return t;
};

function updateGate(s: State, problemId: string, grade: number, solved: boolean): void {
  const { gradeOf } = tallyOf(s);
  let g = gradeOf[problemId];
  if (!g) {
    g = { problemId, best: 0, completed: false, bestSolved: 0 };
    gradeOf[problemId] = g;
    s.proofGate.grades.push(g);
  }
  const wasQualified = g.bestSolved >= PROOF_GATE_GRADE;
  g.best = Math.max(g.best, grade);
  if (solved) {
    g.completed = true;
    g.bestSolved = Math.max(g.bestSolved, grade);
  }
  if (!wasQualified && g.bestSolved >= PROOF_GATE_GRADE) s.proofGate.have++;
  s.proofGate.open = s.proofGate.open || s.proofGate.have >= PROOF_GATE_PROOFS;
}

function defaultStartNodes(nodes: NodeState[]): Record<Track, Level> {
  return Object.fromEntries(TRACKS.map((t) => [t, firstPresentLevel(t, nodes)])) as Record<Track, Level>;
}

function startNodesFrom(s: State): Record<Track, Level> {
  const out = {} as Record<Track, Level>;
  for (const t of TRACKS) {
    let level = firstPresentLevel(t, s.nodes);
    for (const r of s.placement.results) {
      const p = s.catalog[r.problemId];
      const at = r.attemptId ? s.attempts[r.attemptId] : undefined;
      if (p && at && isSolve(at, p) && r.score !== undefined && r.score >= UNLOCK_SCORE && p.tracks.includes(t) && p.level > level) level = p.level;
    }
    out[t] = level;
  }
  return out;
}

function recordComparison(s: State, now: AttemptRecord, p: Problem): void {
  const firstId = s.byProblem[now.problemId]?.[0];
  const first = firstId ? s.attempts[firstId] : undefined;
  if (!first || first.id === now.id || s.startDay === undefined) return;
  // The milestone measures a successful re-solve from week 8 on, not any other encounter with the problem.
  if (!isSolve(now, p) || daysBetween(s.startDay, dayOf(now.startedAt)) < (SESSION_START_WEEK - 1) * 7) return;
  if (daysBetween(s.startDay, dayOf(first.startedAt)) >= 7) return;
  if (first.firstIdeaMinutes === undefined || now.firstIdeaMinutes === undefined) return;
  s.resolveComparisons = s.resolveComparisons.filter((c) => c.problemId !== now.problemId);
  s.resolveComparisons.push({
    problemId: now.problemId,
    thenMinutes: first.firstIdeaMinutes,
    nowMinutes: now.firstIdeaMinutes,
    thenAttemptId: first.id,
    nowAttemptId: now.id,
  });
}

/** Miss types drive the next step: knowledge, recognition, execution, triage. */
function missResponse(s: State, a: AttemptRecord, p: Problem, miss: NonNullable<AttemptRecord["missType"]>, day: string, at: string): void {
  switch (miss) {
    case "knowledge": {
      let ladderProblem: string | null = null;
      // A technique whose own level or exercises are not reached has no lesson to send the learner to; one held back only by an unmastered
      // prerequisite still goes to the planner, which teaches that prerequisite.
      const open = p.techniques.filter((tid) => {
        const t = s.content.techniques.find((x) => x.id === tid);
        const why = t && s.skills[tid] ? lockReason(s, t) : undefined;
        return !why || why.kind === "prerequisite";
      });
      for (const tid of p.techniques) {
        const t = s.content.techniques.find((x) => x.id === tid);
        // A locked technique has no lesson yet, so its exercises are not offered through a miss either.
        if (s.skills[tid]?.status === "locked") continue;
        const pick = t?.ladder.apply.find((id) => id !== p.id && s.catalog[id] && problemReached(s, s.catalog[id] as Problem));
        if (pick) {
          ladderProblem = pick;
          break;
        }
      }
      if (p.techniques.length === 0 || open.length > 0) s.followups.push({ id: `knowledge:${a.id}`, kind: "knowledge", problemId: ladderProblem, techniqueIds: open, dueDay: day, fromAttempt: a.id });
      return;
    }
    case "recognition":
      for (const tid of p.techniques) {
        const t = s.content.techniques.find((x) => x.id === tid);
        // A locked technique shows its name and what it needs, so its trigger stays out of Review until its lesson opens.
        if (t && !(hasGraph(s.content.techniques) && s.skills[tid]?.status === "locked")) addCard(s, { id: `technique-${tid}`, kind: "technique", techniqueId: tid, prompt: `${t.name}: when do you reach for it?`, answer: t.trigger }, at);
      }
      return;
    case "execution":
      if (offerable(p)) s.followups.push({ id: `rewrite:${a.id}`, kind: "rewrite", problemId: p.id, techniqueIds: [], dueDay: addDays(day, 1), fromAttempt: a.id });
      return;
    case "triage":
      s.followups.push({ id: `timed-packet:${a.id}`, kind: "timed-packet", problemId: null, techniqueIds: [], dueDay: addDays(day, 1), fromAttempt: a.id });
      return;
  }
}

/** The quiz packet that has been started and not finished. */
export function openQuiz(s: State): QuizRecord | undefined {
  return s.quizzes.find((q) => q.finishedAt === undefined);
}

/** A technique that was reviewed (a scored attempt or its card graded) no longer waits on a quiz miss. */
function clearQuizMisses(s: State, techniqueIds: readonly string[]): void {
  if (techniqueIds.length === 0) return;
  for (const f of s.followups) if (f.kind === "quiz-miss") f.techniqueIds = f.techniqueIds.filter((t) => !techniqueIds.includes(t));
  s.followups = s.followups.filter((f) => f.kind !== "quiz-miss" || f.techniqueIds.length > 0);
}

function recordQuizAttempt(s: State, a: AttemptRecord, p: Problem, score: number): void {
  const q = s.quizzes.find((x) => x.packetId === a.packetId);
  if (!q) return;
  const passed = isSolve(a, p) && score >= UNLOCK_SCORE && a.hints === 0;
  for (const tid of p.techniques) {
    const r = q.results.find((x) => x.techniqueId === tid);
    if (r) r.passed = r.passed && passed;
    else q.results.push({ techniqueId: tid, passed });
  }
}

function onJournal(s: State, e: EventOf<"journal.saved">): void {
  const a = s.attempts[e.attemptId];
  if (!a) return issue(s, "unknown-attempt", `no attempt ${e.attemptId}`, e.id);
  a.journalAt ??= e.at;
  const p = s.catalog[a.problemId];
  if (!p) return;
  if (e.firstMove.trim()) {
    addCard(s, { id: `first-move-${p.id}`, kind: "first-move", problemId: p.id, prompt: `${p.label}: what is your first move?`, answer: e.firstMove }, e.at);
  }
  const tag = normalizeTag(e.memoryTag);
  if (!tag) return;
  const t = s.tricks.find((x) => x.tag === tag);
  if (t) {
    t.count++;
    if (e.explainIt.trim()) t.explainIt = e.explainIt;
    if (e.keyLemma.trim()) t.keyLemma = e.keyLemma;
  } else {
    s.tricks.push({ tag, firstProblemId: p.id, firstAt: e.at, count: 1, explainIt: e.explainIt, keyLemma: e.keyLemma });
  }
}

function onReview(s: State, e: EventOf<"review.graded">): void {
  const c = s.cards[e.cardId];
  if (!c) return issue(s, "unknown-card", `no recall card ${e.cardId}`, e.id);
  const now = new Date(e.at);
  const next = scheduler.next(c.fsrs, now, e.rating as Grade).card;
  c.fsrs = next;
  c.dueDay = dayAtOffset(next.due, offsetMinutes(e.at));
  c.reviews++;
  s.reviewLog.push({ cardId: c.id, at: e.at, rating: e.rating });
  if (c.kind === "technique" && c.techniqueId) clearQuizMisses(s, [c.techniqueId]);
}

function onPacketStart(s: State, e: EventOf<"packet.started">): void {
  // A packet is started once; a later start with the same packet id must not reset a recorded packet or its tally.
  if (s.packets[e.packetId]) return;
  if (e.kind === "exam") {
    const paper = paperOf(s, e.paperId);
    if (!paper || !e.hat) return issue(s, "exam-invalid", `exam ${e.packetId} names no known paper and hat`, e.id);
    if (paper.hat !== e.hat) return issue(s, "exam-invalid", `paper ${paper.id} is for the ${paper.hat} hat, not ${e.hat}`, e.id);
    if (e.problemIds.join() !== paper.problemIds.join()) return issue(s, "exam-invalid", `exam ${e.packetId} does not list the problems of paper ${paper.id} in order`, e.id);
    const offer = examOffer(s, e.hat, e.at);
    if (!offer.blocked && offer.paper?.id !== paper.id) return issue(s, "exam-invalid", `the ${e.hat} exam uses paper ${offer.paper?.id}, not ${paper.id}`, e.id);
    if (offer.blocked) return issue(s, "exam-invalid", `the ${e.hat} exam cannot start: ${offer.blocked}${offer.availableOn ? ` until ${offer.availableOn}` : ""}`, e.id);
    s.packets[e.packetId] = { id: e.packetId, kind: "exam", problemIds: e.problemIds, startedAt: e.at, hat: e.hat, paperId: paper.id };
    return;
  }
  s.packets[e.packetId] = { id: e.packetId, kind: e.kind, problemIds: e.problemIds, startedAt: e.at };
  if (e.kind === "session" && e.problemIds.length === 6) s.openSessionId = e.packetId;
  if (e.kind === "timed" && e.packetId.startsWith("quiz-") && !openQuiz(s)) s.quizzes.push({ packetId: e.packetId, startedAt: e.at, problemIds: e.problemIds, results: [] });
  if (e.kind === "placement") {
    s.placement = { packetId: e.packetId, problemIds: e.problemIds, probeIds: [], done: false, results: [], startNodes: defaultStartNodes(s.nodes) };
  }
}

function onPacketFinish(s: State, e: EventOf<"packet.finished">): void {
  const p = s.packets[e.packetId];
  if (!p) return issue(s, "unknown-attempt", `no packet ${e.packetId}`, e.id);
  if (p.finishedAt) return;
  if (p.kind === "session") {
    tallyOf(s).sessions++;
    if (s.openSessionId === p.id) delete s.openSessionId;
  }
  p.finishedAt = e.at;
  if (e.minutes !== undefined) p.minutes = e.minutes;
  if (p.kind === "exam") return finishExam(s, p, e.at);
  if (p.kind === "placement" && s.placement.packetId === p.id) s.placement.done = true;
  const quiz = s.quizzes.find((x) => x.packetId === p.id);
  if (quiz) finishQuiz(s, quiz, e.at, new Set(e.skipped ?? []));
  else if (p.kind === "timed") s.followups = s.followups.filter((f) => f.kind !== "timed-packet");
}

/** Scores a finished exam, finds its performance and, when it reaches the hat's floor, writes the rank. */
function finishExam(s: State, p: PacketRecord, at: string): void {
  if (!p.hat) return;
  const scores = p.problemIds.map((pid) => {
    const scored = (s.byProblem[pid] ?? []).map((id) => s.attempts[id]).filter((a): a is AttemptRecord => a?.packetId === p.id && a.score !== undefined);
    return Math.max(0, ...scored.map((a) => a.score as number));
  });
  const priors = p.problemIds.map((pid) => s.catalog[pid]?.rating ?? 0);
  const performance = examPerformance(priors, scores);
  const score = scores.reduce((a, b) => a + b, 0);
  const passed = score >= p.problemIds.length - 1e-9 || (score > 1e-9 && performance >= hatPassPerformance(p.hat));
  p.result = { score, max: p.problemIds.length, performance, passed };
  if (passed && !s.ranks.some((r) => r.hat === p.hat)) s.ranks.push({ hat: p.hat, earnedAt: at, packetId: p.id, performance });
}

/**
 * A technique of a quiz problem that was not passed (including a problem never finished) returns as a review the next day.
 * `skipped` names the rows the learner could no longer open when they pressed Finish; it is written into the event so a quiz finished
 * earlier keeps the result it had, whatever has left practice since.
 */
function finishQuiz(s: State, q: QuizRecord, at: string, skipped: ReadonlySet<string>): void {
  q.finishedAt = at;
  for (const pid of q.problemIds) {
    const finished = (s.byProblem[pid] ?? []).some((id) => s.attempts[id]?.packetId === q.packetId && s.attempts[id]?.finishedAt !== undefined);
    if (finished || skipped.has(pid)) continue;
    for (const tid of s.catalog[pid]?.techniques ?? []) {
      const r = q.results.find((x) => x.techniqueId === tid);
      if (r) r.passed = false;
      else q.results.push({ techniqueId: tid, passed: false });
    }
  }
  const missed = q.results.filter((r) => !r.passed).map((r) => r.techniqueId);
  if (missed.length > 0) s.followups.push({ id: `quiz-miss:${q.packetId}`, kind: "quiz-miss", problemId: null, techniqueIds: missed, dueDay: addDays(dayOf(at), 1), fromAttempt: q.packetId });
}

function onProblemAdded(s: State, e: EventOf<"problem.added">): void {
  if (s.catalog[e.problem.id]) return issue(s, "problem-exists", `problem ${e.problem.id} already exists`, e.id);
  if (e.problem.exam) return issue(s, "invalid-problem", `${e.problem.id}: exam problems come only from content`, e.id);
  // A problem added by an older version carries a level from the six-level ladder; its prior decides the level now.
  const resolved = resolveProblem(e.problem);
  const [lo, hi] = levelWindow(resolved.level);
  const fitted = resolved.rating >= lo && resolved.rating <= hi ? resolved.level : levelOfRating(resolved.rating);
  const p = fitted === undefined ? resolved : { ...resolved, level: fitted };
  const absent = new Set(s.nodes.filter((n) => n.status === "absent").map((n) => nodeKey(n.track, n.level)));
  const techIds = new Set(s.content.techniques.map((t) => t.id));
  const errors = checkProblem(p, absent, techIds, p.id);
  if (errors.length > 0) return issue(s, "invalid-problem", errors.join("; "), e.id);
  s.catalog[p.id] = p;
}

/** Replay-side facts about settings that the Settings value cannot hold: a goal set outright wins over weeklyHours. */
const settingsTally = new WeakMap<State, { goalSet: boolean; lifted: Set<Track> }>();
const settingsTallyOf = (s: State): { goalSet: boolean; lifted: Set<Track> } => {
  let t = settingsTally.get(s);
  if (!t) settingsTally.set(s, (t = { goalSet: false, lifted: new Set() }));
  return t;
};

/** The rating a track with no attempts starts at: its own override, else 1000 for a beginner and 1300 otherwise. */
export function startRatingOf(settings: Settings, track: Track): number {
  return settings.startRatings[track] ?? (settings.experience === "none" ? BEGINNER_START_RATING : DEFAULT_START_RATING);
}

function onSettings(s: State, e: EventOf<"settings.changed">): void {
  const x = e.settings;
  const tally = settingsTallyOf(s);
  if (x.weeklyHours !== undefined) {
    s.settings.weeklyHours = x.weeklyHours;
    if (!tally.goalSet) s.settings.dailyXpGoal = dailyShareOfWeek(x.weeklyHours);
  }
  if (x.dailyXpGoal !== undefined) {
    s.settings.dailyXpGoal = x.dailyXpGoal;
    tally.goalSet = true;
  }
  if (x.trackFocus) s.settings.trackFocus = x.trackFocus;
  if (x.sessionDay !== undefined) s.settings.sessionDay = x.sessionDay;
  if (x.startRatings) {
    for (const [t, r] of Object.entries(x.startRatings) as [Track, number][]) {
      s.settings.startRatings[t] = r;
      if (s.ratings[t].attempts === 0) s.ratings[t].rating = r;
    }
  }
  if (x.experience !== undefined) {
    s.settings.experience = x.experience;
    for (const t of TRACKS) if (s.ratings[t].attempts === 0 && !tally.lifted.has(t)) s.ratings[t].rating = startRatingOf(s.settings, t);
  }
}

// ---------- derived views, re-evaluated after every event ----------
// Solve counts, the proof gate and the Putnam sets are kept as their source events arrive,
// so these passes only latch states and read counters.

function evaluate(s: State, at: string): void {
  evaluateNodes(s, at);
  evaluateSkills(s, at);
  evaluateMilestones(s, at);
}

/**
 * Latches each node's unlock and pass. A node opens when it is the track's first level, or placement put you at or past
 * it, or three solves are in the node to its left, and then only when its gates are met: the hat that opens its level
 * (L2, L4, L6, L8; a node placement opened needs none) and the proof gate from level 7. Analysis and linear algebra
 * have no node before level 5; their level-5 node opens with any core track's level-5 node and lifts their rating.
 */
function evaluateNodes(s: State, at: string): void {
  // One node opening can open another (a core L5 node opens the calibrated tracks' L5 nodes), so repeat until none changes.
  for (let again = true; again; ) {
    const before = s.nodes.filter((n) => n.unlockedAt !== undefined).length;
    evaluateNodesOnce(s, at);
    again = s.nodes.filter((n) => n.unlockedAt !== undefined).length > before;
  }
}

function evaluateNodesOnce(s: State, at: string): void {
  const coreL5Open = s.nodes.some((n) => n.level === CALIBRATED_FIRST_LEVEL && (CORE_TRACKS as readonly Track[]).includes(n.track) && n.unlockedAt !== undefined);
  for (const n of s.nodes) {
    if (n.status === "absent") continue;
    const calibrated = (CALIBRATED_TRACKS as readonly Track[]).includes(n.track);
    const first = firstPresentLevel(n.track, s.nodes);
    const left = s.nodes.find((x) => x.track === n.track && x.level === n.level - 1);
    const viaLeft = !!left && left.status !== "absent" && left.solves >= UNLOCK_SOLVES;
    const start = s.placement.startNodes[n.track];
    const viaStart = s.placement.done && start > first && n.level <= start;
    const viaCore = calibrated && n.level === first && coreL5Open;
    const reachable = calibrated && n.level === first ? viaCore || viaStart : n.level === first || viaStart || viaLeft;
    const hat = hatForLevel(n.level);
    const hatOk = hat === undefined || viaStart || s.ranks.some((r) => r.hat === hat);
    const proofOk = n.level < PROOF_GATE_LEVEL || s.proofGate.open;
    if (!n.unlockedAt && reachable && hatOk && proofOk) {
      n.unlockedAt = at;
      if (calibrated && n.level === first) liftCalibrated(s, n.track, at);
    }
    if (n.unlockedAt && !n.passedAt && n.solves >= PASS_SOLVES && s.ratings[n.track].rating >= n.threshold) n.passedAt = at;
    n.status = n.passedAt ? "passed" : n.unlockedAt ? "unlocked" : "locked";
    if (n.status === "locked") n.blockedBy = !reachable ? (calibrated && n.level === first ? "core-level-5" : "left-node") : !proofOk ? "proof-gate" : "hat";
    else delete n.blockedBy;
  }
}

/** A calibrated track has no contest practice below level 5, so its rating is lifted to the level-5 centre when the level opens. */
function liftCalibrated(s: State, track: Track, at: string): void {
  settingsTallyOf(s).lifted.add(track);
  if (s.ratings[track].rating < CALIBRATED_LIFT_RATING) {
    s.ratings[track].rating = CALIBRATED_LIFT_RATING;
    s.ratingHistory.push({ track, at, rating: CALIBRATED_LIFT_RATING });
  }
}

function evaluateMilestones(s: State, at: string): void {
  const sessions = tallyOf(s).sessions;
  const putnamSolved = s.putnam.solved.length;
  const defs: [string, string, number, number][] = [
    ["placement-done", "Placement map complete", s.placement.done ? 1 : 0, 1],
    ...TRICK_MILESTONES.map((n): [string, string, number, number] => [`tricks-${n}`, `${n} tricks in your book`, s.tricks.length, n]),
    ["first-proof-8", "First proof graded 8 or more", s.proofGate.have, 1],
    ["first-putnam-attempt", "First Putnam attempt", s.putnam.tried.length, 1],
    ["first-putnam-solve", "First Putnam solve", putnamSolved, 1],
    ["putnam-solves-10", "10 Putnam solves", putnamSolved, 10],
    ["first-session", "First weekly sitting", sessions, 1],
    ["week8-resolve", "Re-solve of week-1 problems, then versus now", s.resolveComparisons.length, WEEK8_RESOLVE_NEED],
  ];
  const prior = new Map(s.milestones.map((m) => [m.id, m]));
  s.milestones = defs.map(([id, label, have, need]): Milestone => {
    const old = prior.get(id);
    const achievedAt = old?.achievedAt ?? (have >= need ? at : undefined);
    return achievedAt ? { id, label, achievedAt, have, need } : { id, label, have, need };
  });
}
