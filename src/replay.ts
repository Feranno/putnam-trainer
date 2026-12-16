import { createEmptyCard, fsrs, generatorParameters, type Grade } from "ts-fsrs";
import { checkProblem, nodeKey, resolveProblem, ABSENT_NODES, type Content, type Problem } from "./content.ts";
import { addDays, dayAtOffset, dayOf, daysBetween, offsetMinutes } from "./dates.ts";
import {
  DEFAULT_START_RATING,
  HINT_SCORE,
  LEVELS,
  PARKED_DAYS,
  PARTIAL_FACTOR,
  PASS_SOLVES,
  PROOF_GATE_GRADE,
  PROOF_GATE_LEVEL,
  PROOF_GATE_PROOFS,
  READ_SOLUTION_SCORE,
  RESOLVE_DAYS,
  TRACKS,
  TRICK_MILESTONES,
  UNLOCK_SCORE,
  UNLOCK_SOLVES,
  WEEK8_RESOLVE_NEED,
  expectedScore,
  hintUnlockMinutes,
  kFactor,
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
  RecallCard,
  Settings,
  State,
} from "./state.ts";

// Deterministic scheduling: fuzz would make the same log replay to different due dates.
const scheduler = fsrs(generatorParameters({ enable_fuzz: false }));

export const DEFAULT_SETTINGS: Settings = { weeklyHours: 7, trackFocus: [], sessionDay: 5, startRatings: {} };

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
  if (problem.kind === "proof" && selfGrade !== undefined) {
    const s = selfGrade / 10;
    return outcome === "read-solution" ? Math.min(s, READ_SOLUTION_SCORE) : s;
  }
  if (outcome === "read-solution") return READ_SOLUTION_SCORE;
  const full = HINT_SCORE[hints];
  return outcome === "partial" ? full * PARTIAL_FACTOR : full;
}

export function bestScoreOf(state: State, problemId: string): number | undefined {
  let best: number | undefined;
  for (const id of state.byProblem[problemId] ?? []) {
    const s = state.attempts[id]?.score;
    if (s !== undefined && (best === undefined || s > best)) best = s;
  }
  return best;
}

export const normalizeTag = (t: string): string => t.trim().toLowerCase().replace(/\s+/g, " ");

function firstPresentLevel(track: Track, nodes: NodeState[]): Level {
  return nodes.find((n) => n.track === track && n.status !== "absent")?.level ?? 1;
}

export function emptyState(content: Content): State {
  const nodes: NodeState[] = [];
  for (const track of TRACKS) {
    for (const level of LEVELS) {
      const threshold = content.roadmap.levels.find((l) => l.level === level)?.threshold ?? 0;
      const absent = ABSENT_NODES.has(nodeKey(track, level));
      nodes.push({ track, level, status: absent ? "absent" : "locked", solves: 0, threshold });
    }
  }
  const startNodes = defaultStartNodes(nodes);
  const ratings = Object.fromEntries(TRACKS.map((t) => [t, { rating: DEFAULT_START_RATING, attempts: 0 }])) as State["ratings"];
  return {
    content,
    catalog: Object.fromEntries(content.problems.map((p) => [p.id, p])),
    settings: { ...DEFAULT_SETTINGS, trackFocus: [], startRatings: {} },
    ratings,
    ratingHistory: [],
    attempts: {},
    attemptOrder: [],
    byProblem: {},
    nodes,
    proofGate: { have: 0, need: PROOF_GATE_PROOFS, open: false, grades: [] },
    placement: { problemIds: [], done: false, results: [], startNodes },
    cards: {},
    resolveQueue: [],
    parked: [],
    followups: [],
    tricks: [],
    milestones: [],
    resolveComparisons: [],
    packets: {},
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
  if (!s.catalog[e.problemId]) return issue(s, "unknown-problem", `no problem ${e.problemId}`, e.id);
  if (s.attempts[e.id]) return;
  s.attempts[e.id] = {
    id: e.id,
    problemId: e.problemId,
    mode: e.mode,
    startedAt: e.at,
    hints: 0,
    hintAtMinutes: {},
    updates: [],
    workedMs: 0,
    workStartedMs: Date.parse(e.at),
  };
  s.attemptOrder.push(e.id);
  (s.byProblem[e.problemId] ??= []).push(e.id);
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
  const minutes = workingMinutes(a, Date.parse(e.at));
  const level = s.catalog[a.problemId]?.level ?? 1;
  if (minutes + 1e-9 < hintUnlockMinutes(level)) {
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
  a.finishedAt = e.at;
  a.outcome = e.outcome;
  a.minutes = workingMinutes(a, finishMs);
  a.workedMs = a.minutes * 60_000;
  a.workStartedMs = null;
  if (e.minutes !== undefined) a.reportedMinutes = e.minutes;
  if (e.selfGrade !== undefined) a.selfGrade = e.selfGrade;
  if (e.missType) a.missType = e.missType;
  if (e.stuckOn) a.stuckOn = e.stuckOn;
  const day = dayOf(e.at);

  if (e.outcome === "parked") {
    s.parked.push({ problemId: a.problemId, since: day, returnOn: addDays(day, PARKED_DAYS) });
    return;
  }

  const score = scoreOf(problem, e.outcome, a.hints, e.selfGrade);
  a.score = score;
  for (const track of problem.tracks) {
    const t = s.ratings[track];
    const expected = expectedScore(t.rating, problem.rating);
    const k = kFactor(t.attempts);
    const before = t.rating;
    t.rating = before + k * (score - expected);
    t.attempts++;
    const update: RatingUpdate = { track, before, after: t.rating, expected, k, score };
    a.updates.push(update);
    s.ratingHistory.push({ track, at: e.at, rating: t.rating, attemptId: a.id });
  }

  if (e.outcome === "solved" && a.hints === 0) {
    s.resolveQueue = s.resolveQueue.filter((r) => r.problemId !== a.problemId);
  } else {
    s.resolveQueue.push({ problemId: a.problemId, dueDay: addDays(day, RESOLVE_DAYS), fromAttempt: a.id });
  }

  if (e.missType) missResponse(s, a, problem, e.missType, day, e.at);

  if (a.mode === "placement" && s.placement.problemIds.includes(a.problemId)) {
    const rest = s.placement.results.filter((r) => r.problemId !== a.problemId);
    rest.push({ problemId: a.problemId, attemptId: a.id, score });
    s.placement.results = rest;
    s.placement.startNodes = startNodesFrom(s);
  }

  if (a.mode === "resolve") recordComparison(s, a);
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
      if (p && r.score !== undefined && r.score >= UNLOCK_SCORE && p.tracks.includes(t) && p.level > level) level = p.level;
    }
    out[t] = level;
  }
  return out;
}

function recordComparison(s: State, now: AttemptRecord): void {
  const firstId = s.byProblem[now.problemId]?.[0];
  const first = firstId ? s.attempts[firstId] : undefined;
  if (!first || first.id === now.id || s.startDay === undefined) return;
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
      for (const tid of p.techniques) {
        const t = s.content.techniques.find((x) => x.id === tid);
        const pick = t?.ladder.apply.find((id) => id !== p.id && s.catalog[id]);
        if (pick) {
          ladderProblem = pick;
          break;
        }
      }
      s.followups.push({ id: `knowledge:${a.id}`, kind: "knowledge", problemId: ladderProblem, techniqueIds: [...p.techniques], dueDay: day, fromAttempt: a.id });
      return;
    }
    case "recognition":
      for (const tid of p.techniques) {
        const t = s.content.techniques.find((x) => x.id === tid);
        if (t) addCard(s, { id: `technique-${tid}`, kind: "technique", techniqueId: tid, prompt: `${t.name}: when do you reach for it?`, answer: t.trigger }, at);
      }
      return;
    case "execution":
      s.followups.push({ id: `rewrite:${a.id}`, kind: "rewrite", problemId: p.id, techniqueIds: [], dueDay: addDays(day, 1), fromAttempt: a.id });
      return;
    case "triage":
      s.followups.push({ id: `timed-packet:${a.id}`, kind: "timed-packet", problemId: null, techniqueIds: [], dueDay: addDays(day, 1), fromAttempt: a.id });
      return;
  }
}

function addCard(s: State, c: Pick<RecallCard, "id" | "kind" | "problemId" | "techniqueId" | "prompt" | "answer">, at: string): void {
  const existing = s.cards[c.id];
  if (existing) {
    existing.prompt = c.prompt;
    existing.answer = c.answer;
    return;
  }
  const fsrsCard = createEmptyCard(new Date(at));
  // A new card is first asked the next day, not minutes after you wrote it.
  const day = dayOf(at);
  fsrsCard.due = new Date(Date.parse(at) + 86_400_000);
  s.cards[c.id] = { ...c, fsrs: fsrsCard, dueDay: addDays(day, 1), reviews: 0 };
}

function onJournal(s: State, e: EventOf<"journal.saved">): void {
  const a = s.attempts[e.attemptId];
  if (!a) return issue(s, "unknown-attempt", `no attempt ${e.attemptId}`, e.id);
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
}

function onPacketStart(s: State, e: EventOf<"packet.started">): void {
  s.packets[e.packetId] = { id: e.packetId, kind: e.kind, problemIds: e.problemIds, startedAt: e.at };
  if (e.kind === "placement") {
    s.placement = { packetId: e.packetId, problemIds: e.problemIds, done: false, results: [], startNodes: defaultStartNodes(s.nodes) };
  }
}

function onPacketFinish(s: State, e: EventOf<"packet.finished">): void {
  const p = s.packets[e.packetId];
  if (!p) return issue(s, "unknown-attempt", `no packet ${e.packetId}`, e.id);
  p.finishedAt = e.at;
  if (e.minutes !== undefined) p.minutes = e.minutes;
  if (p.kind === "placement" && s.placement.packetId === p.id) s.placement.done = true;
  if (p.kind === "timed") s.followups = s.followups.filter((f) => f.kind !== "timed-packet");
}

function onProblemAdded(s: State, e: EventOf<"problem.added">): void {
  if (s.catalog[e.problem.id]) return issue(s, "problem-exists", `problem ${e.problem.id} already exists`, e.id);
  const p = resolveProblem(e.problem);
  const absent = new Set(s.nodes.filter((n) => n.status === "absent").map((n) => nodeKey(n.track, n.level)));
  const techIds = new Set(s.content.techniques.map((t) => t.id));
  const errors = checkProblem(p, absent, techIds, p.id);
  if (errors.length > 0) return issue(s, "invalid-problem", errors.join("; "), e.id);
  s.catalog[p.id] = p;
}

function onSettings(s: State, e: EventOf<"settings.changed">): void {
  const x = e.settings;
  if (x.weeklyHours !== undefined) s.settings.weeklyHours = x.weeklyHours;
  if (x.trackFocus) s.settings.trackFocus = x.trackFocus;
  if (x.sessionDay !== undefined) s.settings.sessionDay = x.sessionDay;
  if (x.startRatings) {
    for (const [t, r] of Object.entries(x.startRatings) as [Track, number][]) {
      s.settings.startRatings[t] = r;
      if (s.ratings[t].attempts === 0) s.ratings[t].rating = r;
    }
  }
}

// ---------- derived views, re-evaluated after every event ----------

function evaluate(s: State, at: string): void {
  evaluateGate(s);
  evaluateNodes(s, at);
  evaluateMilestones(s, at);
}

function evaluateGate(s: State): void {
  const best = new Map<string, number>();
  for (const id of s.attemptOrder) {
    const a = s.attempts[id];
    const p = a && s.catalog[a.problemId];
    if (!a || !p || p.kind !== "proof" || a.selfGrade === undefined || a.outcome === undefined || a.outcome === "parked") continue;
    best.set(p.id, Math.max(best.get(p.id) ?? 0, a.selfGrade));
  }
  const grades = [...best].map(([problemId, b]) => ({ problemId, best: b }));
  const have = grades.filter((g) => g.best >= PROOF_GATE_GRADE).length;
  s.proofGate = { have, need: PROOF_GATE_PROOFS, open: s.proofGate.open || have >= PROOF_GATE_PROOFS, grades };
}

function evaluateNodes(s: State, at: string): void {
  const solveCount = new Map<string, number>();
  for (const p of Object.values(s.catalog)) {
    const best = bestScoreOf(s, p.id);
    if (best === undefined || best < UNLOCK_SCORE) continue;
    for (const t of p.tracks) solveCount.set(nodeKey(t, p.level), (solveCount.get(nodeKey(t, p.level)) ?? 0) + 1);
  }
  for (const n of s.nodes) {
    if (n.status === "absent") continue;
    n.solves = solveCount.get(nodeKey(n.track, n.level)) ?? 0;
    const first = firstPresentLevel(n.track, s.nodes);
    const left = s.nodes.find((x) => x.track === n.track && x.level === n.level - 1);
    const viaLeft = !!left && left.status !== "absent" && left.solves >= UNLOCK_SOLVES;
    const viaStart = s.placement.done && n.level <= s.placement.startNodes[n.track];
    const reachable = n.level === first || viaStart || viaLeft;
    const gateOk = n.level < PROOF_GATE_LEVEL || s.proofGate.open;
    if (!n.unlockedAt && reachable && gateOk) n.unlockedAt = at;
    if (n.unlockedAt && !n.passedAt && n.solves >= PASS_SOLVES && s.ratings[n.track].rating >= n.threshold) n.passedAt = at;
    n.status = n.passedAt ? "passed" : n.unlockedAt ? "unlocked" : "locked";
    if (n.status === "locked") n.blockedBy = reachable && !gateOk ? "proof-gate" : "left-node";
    else delete n.blockedBy;
  }
}

function evaluateMilestones(s: State, at: string): void {
  const solvedPutnam = new Set<string>();
  const triedPutnam = new Set<string>();
  const solvedAll = new Set<string>();
  for (const id of s.attemptOrder) {
    const a = s.attempts[id];
    const p = a && s.catalog[a.problemId];
    if (!a || !p) continue;
    if (p.source === "putnam") {
      triedPutnam.add(p.id);
      if (a.outcome === "solved") solvedPutnam.add(p.id);
    }
    if (a.outcome === "solved") solvedAll.add(p.id);
  }
  const sessions = Object.values(s.packets).filter((p) => p.kind === "session" && p.finishedAt).length;
  const defs: [string, string, number, number][] = [
    ["placement-done", "Placement map complete", s.placement.done ? 1 : 0, 1],
    ...TRICK_MILESTONES.map((n): [string, string, number, number] => [`tricks-${n}`, `${n} tricks in your book`, s.tricks.length, n]),
    ["first-proof-8", "First proof graded 8 or more", s.proofGate.grades.filter((g) => g.best >= PROOF_GATE_GRADE).length, 1],
    ["first-putnam-attempt", "First Putnam attempt", triedPutnam.size, 1],
    ["first-putnam-solve", "First Putnam solve", solvedPutnam.size, 1],
    ["putnam-solves-10", "10 Putnam solves", solvedPutnam.size, 10],
    ["first-session", "First 90-minute session", sessions, 1],
    ["week8-resolve", "Re-solve of week-1 problems, then versus now", s.resolveComparisons.length, WEEK8_RESOLVE_NEED],
  ];
  const prior = new Map(s.milestones.map((m) => [m.id, m]));
  s.milestones = defs.map(([id, label, have, need]): Milestone => {
    const old = prior.get(id);
    const achievedAt = old?.achievedAt ?? (have >= need ? at : undefined);
    return achievedAt ? { id, label, achievedAt, have, need } : { id, label, have, need };
  });
}
