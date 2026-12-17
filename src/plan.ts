import { addDays, dayOf, daysBetween, weekdayMon0, type Day } from "./dates.ts";
import {
  FRONTIER_BAND,
  MAX_RECALL_CARDS_PER_DAY,
  SESSION_MINUTES,
  SESSION_START_WEEK,
  STRETCH_BAND,
  TECHNIQUE_REPEAT_DAYS,
  TRACKS,
  LESSON_MAX_PROBLEMS,
  LESSON_MINUTES,
  LESSON_PROBLEM_MINUTES,
  QUIZ_PROBLEM_MINUTES,
  SKILL_REVIEW_MAX_MINUTES,
  SKILL_REVIEW_MINUTES,
  problemMinutes as problemMinutesOf,
  WEEK8_RESOLVE_NEED,
  expectedScore,
  PROOF_GATE_GRADE,
  PROOF_ROUTE_WEEK,
  EARLY_WEEKS,
  PROOF_GATE_LEVEL,
  examTotalMinutes,
  type Hat,
  type Track,
} from "./rules.ts";
import type { Problem } from "./content.ts";
import type { Settings, State } from "./state.ts";
import { offerable, problemReached, unavailable } from "./skills.ts";
import { ancestorDepths, hasGraph } from "./graph.ts";
import { buildQuiz, quizStatus } from "./quiz.ts";
import { openQuiz } from "./replay.ts";
import { nextExamOffer, openExam } from "./exams.ts";

export type ReasonCode =
  | "least-recent-track"
  | "easy-start"
  | "stretch"
  | "proof-rewrite"
  | "resolve-due"
  | "parked-return"
  | "miss-response"
  | "recall"
  | "session"
  | "putnam-intro"
  | "skill-review"
  | "lesson"
  | "quiz"
  | "prerequisite-gap"
  | "proof-gate"
  | "exam";

export interface PlanReason {
  code: ReasonCode;
  /** Expected chance of solving unaided; null where no single problem is meant. */
  expected: number | null;
  track: Track | null;
  detail: string;
}

export interface PlanItem {
  kind: "recall" | "frontier" | "stretch" | "resolve" | "parked" | "rewrite" | "knowledge" | "timed-packet" | "session" | "putnam-intro" | "lesson" | "skill-review" | "quiz" | "exam";
  minutes: number;
  /** The learner may skip it; its minutes are not part of the day's budget. */
  optional?: boolean;
  reason: PlanReason;
  problemId?: string | null;
  problemIds?: string[];
  /** The recorded session this item continues, so it can be finished by id. */
  packetId?: string;
  cardIds?: string[];
  techniqueIds?: string[];
  /** Another task that may take this one's place: a different problem the same rules would offer. */
  alternate?: { problemId: string; track: Track; expected: number };
  /** An exam item: the hat it is for and the paper it would use. */
  hat?: Hat;
  paperId?: string;
  /** Two packets of three problems, 90 minutes each. */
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

/** The day's budget in minutes is the daily XP goal: one XP is about a minute of focused work. */
export const dayMinutesFor = (s: Settings): number => s.dailyXpGoal;

const problemMinutes = (p: Problem): number => problemMinutesOf(p.level);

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
  maxMinutes = Infinity,
  preferHinted = false,
): { problem: Problem; expected: number } | undefined {
  const rating = state.ratings[track].rating;
  let best: { problem: Problem; expected: number; dist: number } | undefined;
  for (const p of Object.values(state.catalog)) {
    if (p.exam || p.withheld || !p.tracks.includes(track) || state.byProblem[p.id]?.length || exclude.has(p.id)) continue;
    // Ladder-only practice serves its technique's lessons and reviews, never the daily frontier or stretch.
    if (p.ladderOnly) continue;
    if (!nodeOpen(state, track, p.level) || problemMinutes(p) > maxMinutes) continue;
    if (p.techniques.some((t) => avoid.has(t))) continue;
    // A problem needs every technique it uses to be ready, being learned or mastered: none waits on a prerequisite.
    if (p.techniques.some((t) => state.skills[t]?.status === "locked")) continue;
    const expected = expectedScore(rating, p.rating);
    if (expected < band.min || expected > band.max) continue;
    const dist = Math.abs(expected - band.target);
    // Among Putnam problems that all fit the band, the hinted ones come first: the early weeks have hints only for them.
    const hintedFirst = preferHinted && p.source === "putnam" && best?.problem.source === "putnam" && (p.hints !== undefined) !== (best.problem.hints !== undefined);
    if (hintedFirst ? p.hints !== undefined : !best || dist < best.dist - 1e-12 || (Math.abs(dist - best.dist) <= 1e-12 && p.id < best.problem.id)) {
      best = { problem: p, expected, dist };
    }
  }
  return best && { problem: best.problem, expected: best.expected };
}

/**
 * The easiest unattempted AMC 8 problem on an open node. Every shipped level 1 prior is at or above the 1000 start rating,
 * so a beginner has no problem in the 55-75% band; this is the offered first task, outside the usual range.
 */
function easyStart(state: State, exclude: ReadonlySet<string>): { problem: Problem; expected: number; track: Track } | undefined {
  let best: { problem: Problem; track: Track } | undefined;
  for (const p of Object.values(state.catalog)) {
    if (p.source !== "amc8" || p.exam || p.withheld || p.ladderOnly || state.byProblem[p.id]?.length || exclude.has(p.id)) continue;
    const track = p.tracks.find((t) => nodeOpen(state, t, p.level));
    if (!track || p.techniques.some((t) => state.skills[t]?.status === "locked")) continue;
    if (!best || p.rating < best.problem.rating || (p.rating === best.problem.rating && p.id < best.problem.id)) best = { problem: p, track };
  }
  return best && { ...best, expected: expectedScore(state.ratings[best.track].rating, best.problem.rating) };
}

function mondayOf(day: Day): Day {
  return addDays(day, -weekdayMon0(day));
}

/**
 * Builds today's plan from replayed state. It serves problems you are 55-75% likely to solve,
 * rotates tracks, and never mentions streaks or speed.
 */
export function plan(state: State, today: Day, settings: Settings = state.settings): TodayPlan {
  const day = planDay(state, today, settings);
  const exam = examItem(state, today);
  return exam ? { ...day, items: [exam, ...day.items] } : day;
}

/**
 * The exam that waits for you: the one in progress, or the lowest eligible hat's exam once no exam started in the
 * last 7 days. It is optional and outside the day's minutes, and it comes first.
 */
function examItem(state: State, today: Day): PlanItem | undefined {
  const open = openExam(state);
  if (open?.hat) {
    const paper = state.content.exams.find((p) => p.id === open.paperId);
    return { kind: "exam", hat: open.hat, ...(open.paperId ? { paperId: open.paperId } : {}), packetId: open.id, problemIds: open.problemIds, minutes: paper ? examTotalMinutes(paper.contest) : 0, optional: true, reason: { code: "exam", expected: null, track: null, detail: "your exam is in progress: finish it, with no hints" } };
  }
  const offer = nextExamOffer(state, today);
  if (!offer || offer.blocked || !offer.paper) return undefined;
  return { kind: "exam", hat: offer.hat, paperId: offer.paper.id, problemIds: offer.paper.problemIds, minutes: examTotalMinutes(offer.paper.contest), optional: true, reason: { code: "exam", expected: null, track: null, detail: `the ${offer.hat} exam is open to you: ${offer.progress.have} of ${offer.progress.of} tracks have passed the level below it` } };
}

function planDay(state: State, today: Day, settings: Settings): TodayPlan {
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
  const early = week <= EARLY_WEEKS;
  const trackOf = (p: Problem): Track => p.tracks[0] ?? "algebra";
  const expectedOf = (p: Problem): number => expectedScore(view.ratings[trackOf(p)].rating, p.rating);

  // A mastered technique's card is reviewed as a short problem under the technique reviews, not as a flashcard.
  const graph = hasGraph(view.content.techniques);
  const dueCards = Object.values(view.cards)
    .filter((c) => c.dueDay <= today && !(graph && c.kind === "technique" && c.techniqueId && view.skills[c.techniqueId]?.status === "mastered"))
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

  // A recorded session stays on the plan until its packet is finished, whatever the week or weekday, so a reload or a
  // return on another day continues it; only a new session waits for the week and weekday.
  const resumed = openSession(state);
  if (resumed) {
    const left = resumed.packets[0].length + resumed.packets[1].length;
    add(
      {
        kind: "session",
        packetId: resumed.id,
        minutes: Math.round((SESSION_MINUTES * left) / 6),
        packets: resumed.packets,
        problemIds: [...resumed.packets[0], ...resumed.packets[1]],
        reason: { code: "session", expected: null, track: null, detail: left === 0 ? "every problem of the weekly session is finished: record the session as finished" : "weekly sitting in progress: 30 minutes for each problem left: the problems still to finish" },
      },
      true,
    );
    return { date: today, week, dayMinutes, items, notices };
  }
  const sessionDone = Object.values(view.packets).some((p) => p.kind === "session" && p.finishedAt && dayOf(p.finishedAt) >= mondayOf(today));
  if (week >= SESSION_START_WEEK && !sessionDone && weekdayMon0(today) >= settings.sessionDay) {
    const packets = sessionOpen(view) ? sessionPackets(view) : undefined;
    if (packets) {
      add(
        {
          kind: "session",
          minutes: SESSION_MINUTES,
          packets,
          problemIds: [...packets[0], ...packets[1]],
          reason: { code: "session", expected: null, track: null, detail: "weekly sitting, 180 minutes: two packets of three" },
        },
        true,
      );
      return { date: today, week, dayMinutes, items, notices };
    }
    if (!sessionOpen(view)) {
      notices.push(`The weekly session waits for a level-${PROOF_GATE_LEVEL} node to open: it needs the proof gate (${view.proofGate.have} of ${view.proofGate.need} written proofs graded ${PROOF_GATE_GRADE} or more) and three solves in the level-${PROOF_GATE_LEVEL - 1} node to its left.`);
    } else {
      notices.push("The weekly session needs one old Putnam half (six problems, none attempted yet) in content; none is intact.");
    }
  }

  if (view.settings.experience !== "none" && !view.placement.done && view.attemptOrder.length === 0) notices.push("Placement has not started: the first packet sets your starting nodes.");

  const dueFollowups = view.followups.filter((f) => f.dueDay <= today).sort((a, b) => (a.dueDay < b.dueDay ? -1 : a.dueDay > b.dueDay ? 1 : a.id < b.id ? -1 : 1));

  // Every pick is checked against what is already planned and the minutes left before it is committed,
  // so no follow-up repeats another item and a blocked one never hides an eligible one behind it.
  const fits = (p: Problem | undefined): boolean => p !== undefined && problemMinutes(p) <= dayMinutes - total;
  const take = (item: PlanItem, problemId: string | null | undefined): boolean => {
    const ok = add(item);
    if (ok && problemId) planned.add(problemId);
    return ok;
  };

  // Frontier: the least recently practised track with a problem in the band.
  const avoid = recentTechniques(view, today);
  const order = trackOrder(view);
  let frontierTrack: Track | undefined;
  let frontierTech: string[] = [];
  const last = lastPracticeDay(view);

  // Prerequisites first: the quiz, the weakest prerequisite of a knowledge miss, due technique reviews, then one lesson.
  const quizItem = graph ? quizFor(view, today) : undefined;
  if (quizItem) {
    if (!add(quizItem.item, quizItem.continuing)) items.push({ ...quizItem.item, optional: true });
    for (const id of quizItem.item.problemIds ?? []) planned.add(id);
  }
  const reviewed = new Set<string>();
  const gapFollowup = !graph ? undefined : dueFollowups.find((f) => f.kind === "knowledge" && weakestPrerequisite(view, f.techniqueIds));
  const weakest = gapFollowup && weakestPrerequisite(view, gapFollowup.techniqueIds);
  if (weakest) {
    const gap = view.skills[weakest]?.status === "mastered" ? reviewItem(view, [weakest], "prerequisite-gap", "you missed a technique that builds on this one: review its prerequisite first") : lessonFor(view, weakest, "prerequisite-gap", "you missed a technique that builds on this one: learn its prerequisite first");
    if (gap && add(gap)) {
      reviewed.add(weakest);
      for (const id of gap.problemIds ?? []) planned.add(id);
    }
  }
  const reviewIds = graph ? dueReviews(view, today, order, reviewed) : [];
  if (reviewIds.length > 0) {
    const item = reviewItem(view, reviewIds, "skill-review", `${reviewIds.length} technique${reviewIds.length === 1 ? "" : "s"} due for review, mixed across tracks`);
    if (item && add(item)) for (const id of item.problemIds ?? []) planned.add(id);
  }
  const lesson = graph ? nextLesson(view, today, order) : undefined;
  if (lesson && add(lesson)) for (const id of lesson.problemIds ?? []) planned.add(id);
  // The daily frontier is picked before any optional follow-up can use the minutes. It prefers one that fits, and
  // is still served when none does, because it is added regardless of the budget (recall may already fill it).
  for (const t of order) {
    // The least recently practised track with any candidate wins; within it a problem that fits the day is preferred,
    // and the frontier is still served when none fits because it is mandatory.
    const pick = pickInBand(view, t, FRONTIER_BAND, avoid, planned, dayMinutes - total, early) ?? pickInBand(view, t, FRONTIER_BAND, avoid, planned, Infinity, early);
    if (!pick) continue;
    frontierTrack = t;
    frontierTech = pick.problem.techniques;
    planned.add(pick.problem.id);
    const since = last[t];
    const alt = alternateFor(view, FRONTIER_BAND, order, avoid, planned, early);
    add(
      {
        kind: "frontier",
        problemId: pick.problem.id,
        minutes: problemMinutes(pick.problem),
        ...(alt ? { alternate: alt } : {}),
        reason: { code: "least-recent-track", expected: pick.expected, track: t, detail: since ? `${t} was last practised on ${since}` : `${t} has not been practised yet` },
      },
      true,
    );
    break;
  }
  if (!frontierTrack) {
    const easy = easyStart(view, planned);
    if (easy) {
      frontierTrack = easy.track;
      frontierTech = easy.problem.techniques;
      planned.add(easy.problem.id);
      add({ kind: "frontier", problemId: easy.problem.id, minutes: problemMinutes(easy.problem), reason: { code: "easy-start", expected: easy.expected, track: easy.track, detail: "no problem sits in your usual 55-75% range yet, so this is the easiest AMC 8 problem: a first task outside that range" } }, true);
      // A learner with no attempt yet starts here: the lesson already placed follows it instead of filling the first day.
      if (Object.keys(view.attempts).length === 0) items.unshift(items.pop() as PlanItem);
    }
  }
  if (!frontierTrack) notices.push("No unattempted problem sits in the 55-75% band for any open track; add problems or open another node.");

  const rewrite = dueFollowups.find((f) => f.kind === "rewrite" && f.problemId && fits(view.catalog[f.problemId]));
  const rewriteProblem = rewrite?.problemId ? view.catalog[rewrite.problemId] : undefined;
  if (rewriteProblem) {
    if (take({ kind: "rewrite", problemId: rewriteProblem.id, minutes: problemMinutes(rewriteProblem), reason: { code: "miss-response", expected: expectedOf(rewriteProblem), track: trackOf(rewriteProblem), detail: "execution miss yesterday: rewrite the solution from scratch" } }, rewriteProblem.id)) {
      // It is picked after the frontier so it cannot starve it, but it is shown first: it answers yesterday.
      const added = items.pop();
      const at = items.findIndex((i) => i.kind === "frontier");
      if (added) items.splice(at < 0 ? items.length : at, 0, added);
    }
  }

  // A follow-up names techniques that were open when the miss happened; only one whose lesson is open now may be sent to. A miss that
  // leaves no open lesson and no ladder problem is answered by the prerequisite or ordinary practice planned above.
  const lessonOpen = (id: string): boolean => !!view.skills[id] && view.skills[id].status !== "locked";
  const knowledge = dueFollowups.find((f) => f.kind === "knowledge" && !(f.problemId && planned.has(f.problemId)) && (f.problemId ? fits(view.catalog[f.problemId]) : (f.techniqueIds.length === 0 || f.techniqueIds.some(lessonOpen)) && 10 <= dayMinutes - total));
  if (knowledge) {
    const p = knowledge.problemId ? view.catalog[knowledge.problemId] : undefined;
    take(
      {
        kind: "knowledge",
        problemId: p?.id ?? null,
        techniqueIds: knowledge.techniqueIds.filter(lessonOpen),
        minutes: p ? problemMinutes(p) : 10,
        reason: { code: "miss-response", expected: p ? expectedOf(p) : null, track: p ? trackOf(p) : null, detail: "knowledge miss: read the technique card, then a level-1 ladder problem" },
      },
      p?.id,
    );
  }

  const dueResolve = [...view.resolveQueue]
    .sort((a, b) => (a.dueDay < b.dueDay ? -1 : a.dueDay > b.dueDay ? 1 : a.problemId < b.problemId ? -1 : 1))
    .find((r) => r.dueDay <= today && view.catalog[r.problemId] && !planned.has(r.problemId) && fits(view.catalog[r.problemId]));
  const resolveProblem = dueResolve && view.catalog[dueResolve.problemId];
  if (dueResolve && resolveProblem) {
    take({ kind: "resolve", problemId: resolveProblem.id, minutes: problemMinutes(resolveProblem), reason: { code: "resolve-due", expected: expectedOf(resolveProblem), track: trackOf(resolveProblem), detail: `re-solve due since ${dueResolve.dueDay}: you needed help the first time` } }, resolveProblem.id);
  } else if (week >= SESSION_START_WEEK && view.resolveComparisons.length < WEEK8_RESOLVE_NEED) {
    const compared = new Set(view.resolveComparisons.map((c) => c.problemId));
    const p = Object.values(view.catalog)
      .filter((c) => offerable(c) && !planned.has(c.id) && !compared.has(c.id) && fits(c) && firstAttemptInWeek1(view, c.id))
      .sort((a, b) => (a.id < b.id ? -1 : 1))[0];
    if (p) take({ kind: "resolve", problemId: p.id, minutes: problemMinutes(p), reason: { code: "resolve-due", expected: expectedOf(p), track: trackOf(p), detail: "then-versus-now: re-solve a week-1 problem and compare time to first idea" } }, p.id);
  }

  const stretchDay = view.startDay !== undefined && daysBetween(view.startDay, today) % 2 === 1;
  if (stretchDay) {
    const weak = weakProof(view, planned, fits);
    if (weak) {
      take({ kind: "rewrite", problemId: weak.problem.id, minutes: problemMinutes(weak.problem), reason: { code: "proof-rewrite", expected: expectedOf(weak.problem), track: trackOf(weak.problem), detail: weak.completed ? `proof self-graded ${weak.grade} of 10: rewrite it toward 8 or more` : weak.grade >= PROOF_GATE_GRADE ? `unfinished proof self-graded ${weak.grade} of 10: finish the write-up` : `proof self-graded ${weak.grade} of 10: revise the write-up toward 8 or more` } }, weak.problem.id);
    } else {
      const exclude = new Set([...avoid, ...frontierTech]);
      const others = order.filter((t) => t !== frontierTrack);
      let placed = false;
      for (const t of others) {
        const pick = pickInBand(view, t, STRETCH_BAND, exclude, planned, dayMinutes - total, early);
        if (!pick) continue;
        const alt = alternateFor(view, STRETCH_BAND, others, exclude, new Set([...planned, pick.problem.id]), early);
        take({ kind: "stretch", problemId: pick.problem.id, minutes: problemMinutes(pick.problem), ...(alt ? { alternate: alt } : {}), reason: { code: "stretch", expected: pick.expected, track: t, detail: "a stretch problem from a different track, harder than your usual" } }, pick.problem.id);
        placed = true;
        break;
      }
      // An in-band stretch that only misses the day's minutes is shown as optional extra practice outside the budget,
      // rather than dropped (the captain's choice), so the required plan and frontier stay intact.
      if (!placed) {
        for (const t of others) {
          const pick = pickInBand(view, t, STRETCH_BAND, exclude, planned, Infinity, early);
          if (!pick) continue;
          items.push({ kind: "stretch", problemId: pick.problem.id, minutes: problemMinutes(pick.problem), optional: true, reason: { code: "stretch", expected: pick.expected, track: t, detail: `optional extra: a stretch problem from a different track; it does not fit in today's ${dayMinutes} minutes, so do it only if you have the time` } });
          planned.add(pick.problem.id);
          break;
        }
      }
    }
  }

  const parked = view.parked
    .filter((x) => x.returnOn <= today && view.catalog[x.problemId] && !planned.has(x.problemId) && fits(view.catalog[x.problemId]))
    .sort((a, b) => (a.returnOn < b.returnOn ? -1 : a.returnOn > b.returnOn ? 1 : a.problemId < b.problemId ? -1 : 1))[0];
  const parkedProblem = parked && view.catalog[parked.problemId];
  if (parked && parkedProblem) {
    take({ kind: "parked", problemId: parkedProblem.id, minutes: problemMinutes(parkedProblem), reason: { code: "parked-return", expected: expectedOf(parkedProblem), track: trackOf(parkedProblem), detail: `parked on ${parked.since}: you said you would come back` } }, parkedProblem.id);
  }

  // Mandatory like the frontier it stands in for, but placed after the follow-ups so a due re-solve or parked problem keeps its minutes.
  // The gate proofs are easy for a placed learner, so the 55-75% band skips them: the route offers them by name.
  const route = week >= PROOF_ROUTE_WEEK ? proofRoute(view, planned) : undefined;
  if (route) {
    const item: PlanItem = {
      kind: "frontier",
      problemId: route.problem.id,
      minutes: problemMinutes(route.problem),
      techniqueIds: route.problem.techniques,
      reason: { code: "proof-gate", expected: expectedOf(route.problem), track: trackOf(route.problem), detail: `proof ${route.index} of ${view.proofGate.need} for the proof gate: read the technique's worked example, write the proof, grade it against the Putnam rubric` },
    };
    add(item, true);
    planned.add(route.problem.id);
  }


  const timed = dueFollowups.find((f) => f.kind === "timed-packet");
  if (timed) {
    // Fill the packet only up to the minutes still free, so it is never built too big to fit and dropped.
    const ids: string[] = [];
    const taken = new Set(planned);
    let minutes = 0;
    for (const t of order) {
      const pick = pickInBand(view, t, FRONTIER_BAND, avoid, taken, dayMinutes - total - minutes, early);
      if (!pick) continue;
      ids.push(pick.problem.id);
      taken.add(pick.problem.id);
      minutes += problemMinutes(pick.problem);
      if (ids.length === 3) break;
    }
    if (ids.length > 0) {
      for (const id of ids) planned.add(id);
      add({ kind: "timed-packet", problemIds: ids, minutes, reason: { code: "miss-response", expected: null, track: null, detail: "triage miss: a timed packet to practise choosing what to attempt" } });
    }
  }

  const intro = putnamIntro(view, planned);
  if (intro) items.push(intro);

  return { date: today, week, dayMinutes, items, notices };
}

/**
 * One optional, hint-enabled first Putnam problem, offered only once a Putnam problem is unlocked, none has been tried
 * and no unlocked one is in the stretch or frontier band of an unlocking track, so the planner would otherwise never
 * show one. With no hinted candidate it offers nothing. It costs no budget minutes.
 */
function putnamIntro(state: State, planned: ReadonlySet<string>): PlanItem | undefined {
  if (state.putnam.tried.length > 0) return undefined;
  const open = Object.values(state.catalog).filter((p) => p.source === "putnam" && !p.exam && !p.withheld && !state.byProblem[p.id]?.length && p.tracks.some((t) => nodeOpen(state, t, p.level)));
  if (open.some((p) => planned.has(p.id))) return undefined;
  // One entry per unlocked track, so the chance and the track named on the item always belong together.
  const options = open.flatMap((p) => p.tracks.filter((t) => nodeOpen(state, t, p.level)).map((track) => ({ p, track, chance: expectedScore(state.ratings[track].rating, p.rating) })));
  const inBand = (c: number): boolean => (c >= STRETCH_BAND.min && c <= STRETCH_BAND.max) || (c >= FRONTIER_BAND.min && c <= FRONTIER_BAND.max);
  if (options.some((o) => inBand(o.chance))) return undefined;
  const pick = options.filter((o) => o.p.hints !== undefined).sort((a, b) => a.p.rating - b.p.rating || (a.p.id === b.p.id ? 0 : a.p.id < b.p.id ? -1 : 1) || b.chance - a.chance)[0];
  if (!pick) return undefined;
  return {
    kind: "putnam-intro",
    problemId: pick.p.id,
    minutes: problemMinutes(pick.p),
    optional: true,
    reason: { code: "putnam-intro", expected: pick.chance, track: pick.track, detail: `optional: a first Putnam problem, untimed with hints allowed; ${pick.chance < STRETCH_BAND.min ? "it is harder than your usual range" : pick.chance > FRONTIER_BAND.max ? "it is easier than your usual range" : "it falls outside your usual practice bands"}` },
  };
}

function firstAttemptInWeek1(state: State, problemId: string): boolean {
  const firstId = state.byProblem[problemId]?.[0];
  const first = firstId ? state.attempts[firstId] : undefined;
  if (!first || state.startDay === undefined || first.firstIdeaMinutes === undefined) return false;
  return daysBetween(state.startDay, dayOf(first.startedAt)) < 7;
}

/**
 * The next written proof below the proof gate's level that has not yet reached the gate grade, unattempted ones first and then
 * those awaiting a rewrite, so a learner whose rating puts them out of the band still meets every gate proof.
 */
function proofRoute(state: State, planned: ReadonlySet<string>): { problem: Problem; index: number } | undefined {
  if (state.proofGate.open) return undefined;
  const qualified = new Set(state.proofGate.grades.filter((g) => g.bestSolved >= PROOF_GATE_GRADE).map((g) => g.problemId));
  const open = Object.values(state.catalog)
    .filter((p) => p.kind === "proof" && offerable(p) && p.source !== "putnam" && p.level < PROOF_GATE_LEVEL && p.tracks.some((t) => nodeOpen(state, t, p.level)) && !qualified.has(p.id) && !planned.has(p.id))
    .sort((a, b) => Number((state.byProblem[a.id]?.length ?? 0) > 0) - Number((state.byProblem[b.id]?.length ?? 0) > 0) || a.rating - b.rating || (a.id < b.id ? -1 : 1));
  const problem = open[0];
  return problem && { problem, index: Math.min(qualified.size + 1, state.proofGate.need) };
}

function weakProof(state: State, planned: ReadonlySet<string>, fits: (p: Problem | undefined) => boolean): { problem: Problem; grade: number; completed: boolean } | undefined {
  const weak = state.proofGate.grades.filter((g) => g.bestSolved < PROOF_GATE_GRADE && !planned.has(g.problemId) && offerable(state.catalog[g.problemId]) && fits(state.catalog[g.problemId]));
  weak.sort((a, b) => (a.problemId < b.problemId ? -1 : 1));
  const g = weak[0];
  const p = g && state.catalog[g.problemId];
  return p && g ? { problem: p, grade: g.completed ? g.bestSolved : g.best, completed: g.completed } : undefined;
}

/** The weekly session needs a level-7 node open: the proof gate and the climb to the first Putnam level are behind you. */
export function sessionOpen(state: State): boolean {
  return state.nodes.some((n) => n.level === PROOF_GATE_LEVEL && (n.status === "unlocked" || n.status === "passed"));
}

/** The unfinished recorded session and the problems with no finished attempt of its own, so a reload resumes it instead of picking another half. */
function openSession(state: State): { id: string; packets: [string[], string[]] } | undefined {
  const id = state.openSessionId;
  const open = id === undefined ? undefined : state.packets[id];
  // A session saved before one of its problems left practice stays readable on its screen but is no longer scheduled or credited.
  if (!open || open.problemIds.some((pid) => unavailable(state, pid))) return undefined;
  // Replay tags each attempt begun inside the session with its packet id; one still running keeps its problem listed.
  const left = (ids: string[]): string[] =>
    ids.filter((id) => !(state.byProblem[id] ?? []).some((aid) => {
      const a = state.attempts[aid];
      return a?.packetId === open.id && a.finishedAt !== undefined;
    }));
  return { id: open.id, packets: [left(open.problemIds.slice(0, 3)), left(open.problemIds.slice(3))] };
}

/** Two packets of three from one intact old Putnam half (slots 1-6 of one year's A or B day), newest year first. */
function sessionPackets(state: State): [string[], string[]] | undefined {
  const halves = new Map<string, Map<number, Problem>>();
  for (const p of Object.values(state.catalog)) {
    const m = /^putnam-(\d{4})-([ab])([1-6])$/.exec(p.id);
    if (p.source !== "putnam" || p.exam || p.withheld || !m || state.byProblem[p.id]?.length) continue;
    const key = `${m[1]}-${m[2]}`;
    const slots = halves.get(key) ?? new Map<number, Problem>();
    slots.set(Number(m[3]), p);
    halves.set(key, slots);
  }
  const intact = [...halves.entries()].filter(([, slots]) => slots.size === 6).sort(([a], [b]) => (a < b ? 1 : -1))[0];
  if (!intact) return undefined;
  const ids = [1, 2, 3, 4, 5, 6].map((n) => (intact[1].get(n) as Problem).id);
  return [ids.slice(0, 3), ids.slice(3, 6)];
}

function alternateFor(
  state: State,
  band: { min: number; max: number; target: number },
  tracks: readonly Track[],
  avoid: ReadonlySet<string>,
  exclude: ReadonlySet<string>,
  early: boolean,
): PlanItem["alternate"] {
  for (const t of tracks) {
    const pick = pickInBand(state, t, band, avoid, exclude, Infinity, early);
    if (pick) return { problemId: pick.problem.id, track: t, expected: pick.expected };
  }
  return undefined;
}

/** The recorded quiz still to finish, or a new one once 150 XP have been earned since the last quiz. */
function quizFor(state: State, today: Day): { item: PlanItem; continuing: boolean } | undefined {
  void today;
  const open = openQuiz(state);
  if (open) {
    const left = open.problemIds.filter((id) => !(state.byProblem[id] ?? []).some((aid) => state.attempts[aid]?.packetId === open.packetId && state.attempts[aid]?.finishedAt !== undefined));
    const techniqueIds = [...new Set(open.problemIds.flatMap((id) => state.catalog[id]?.techniques ?? []))];
    return {
      continuing: true,
      item: { kind: "quiz", packetId: open.packetId, problemIds: left, techniqueIds, minutes: left.length * QUIZ_PROBLEM_MINUTES, reason: { code: "quiz", expected: null, track: null, detail: left.length === 0 ? "every quiz problem is finished: record the quiz as finished" : "quiz in progress: no hints, no notes" } },
    };
  }
  if (!quizStatus(state).due) return undefined;
  const q = buildQuiz(state);
  if (!q) return undefined;
  return {
    continuing: false,
    item: { kind: "quiz", packetId: `quiz-${state.quizzes.length + 1}`, problemIds: q.problemIds, techniqueIds: q.techniqueIds, minutes: q.problemIds.length * QUIZ_PROBLEM_MINUTES, reason: { code: "quiz", expected: null, track: null, detail: "150 XP since your last quiz: a short timed quiz on techniques you mastered since, with no hints" } },
  };
}

/** The unmastered prerequisite to learn first, else the mastered one with the weakest memory, among the prerequisites of the missed techniques. */
function weakestPrerequisite(state: State, techniqueIds: readonly string[]): string | undefined {
  const all = new Set<string>();
  for (const t of techniqueIds) for (const q of ancestorDepths(state.content.techniques, t).keys()) all.add(q);
  const byId = new Map(state.content.techniques.map((t) => [t.id, t]));
  const rank = (id: string): [number, number] => {
    const sk = state.skills[id];
    if (sk?.status !== "mastered") {
      // Only one whose lesson is open (prerequisites mastered, its level node and exercises reached) can be learned now.
      return [sk && sk.status !== "locked" ? 0 : 3, 0];
    }
    return [1, state.cards[sk.cardId ?? ""]?.fsrs.stability ?? 0];
  };
  return [...all].filter((id) => rank(id)[0] < 3).sort((a, b) => rank(a)[0] - rank(b)[0] || rank(a)[1] - rank(b)[1] || (a < b ? -1 : 1))[0];
}

/** Mastered techniques due today, plus those a quiz missed, taken in turn from each track up to 15 minutes. */
function dueReviews(state: State, today: Day, order: readonly Track[], skip: ReadonlySet<string>): string[] {
  const due = new Set<string>();
  for (const t of state.content.techniques) {
    const sk = state.skills[t.id];
    if (sk?.status === "mastered" && sk.dueDay !== null && sk.dueDay <= today) due.add(t.id);
  }
  for (const f of state.followups) if (f.kind === "quiz-miss" && f.dueDay <= today) for (const t of f.techniqueIds) due.add(t);
  const lanes = new Map<Track, string[]>();
  for (const t of state.content.techniques) {
    if (!due.has(t.id) || skip.has(t.id)) continue;
    const track = t.tracks.find((x) => order.includes(x)) ?? "algebra";
    const key = order.find((x) => t.tracks.includes(x)) ?? track;
    const lane = lanes.get(key) ?? [];
    lane.push(t.id);
    lanes.set(key, lane);
  }
  for (const lane of lanes.values()) lane.sort((a, b) => ((state.skills[a]?.dueDay ?? "") < (state.skills[b]?.dueDay ?? "") ? -1 : (state.skills[a]?.dueDay ?? "") > (state.skills[b]?.dueDay ?? "") ? 1 : a < b ? -1 : 1));
  const max = Math.floor(SKILL_REVIEW_MAX_MINUTES / SKILL_REVIEW_MINUTES);
  const out: string[] = [];
  while (out.length < max && [...lanes.values()].some((l) => l.length > 0)) {
    for (const t of order) {
      const next = lanes.get(t)?.shift();
      if (next && out.length < max) out.push(next);
    }
  }
  return out;
}

function reviewItem(state: State, techniqueIds: string[], code: "skill-review" | "prerequisite-gap", detail: string): PlanItem | undefined {
  const byId = new Map(state.content.techniques.map((t) => [t.id, t]));
  const problemIds = techniqueIds.flatMap((id) => {
    const pid = byId.get(id)?.ladder.choose.find((x) => state.catalog[x] && problemReached(state, state.catalog[x]));
    return pid ? [pid] : [];
  });
  const first = byId.get(techniqueIds[0] ?? "");
  return {
    kind: "skill-review",
    techniqueIds,
    cardIds: techniqueIds.flatMap((id) => (state.skills[id]?.cardId ? [state.skills[id].cardId as string] : [])),
    problemIds,
    minutes: techniqueIds.length * SKILL_REVIEW_MINUTES,
    reason: { code, expected: null, track: first?.tracks[0] ?? null, detail },
  };
}

function lessonFor(state: State, techniqueId: string, code: "lesson" | "prerequisite-gap", detail: string): PlanItem | undefined {
  const t = state.content.techniques.find((x) => x.id === techniqueId);
  if (!t) return undefined;
  const problemIds = t.ladder.apply.filter((id) => state.catalog[id] && problemReached(state, state.catalog[id]) && !state.byProblem[id]?.length).slice(0, LESSON_MAX_PROBLEMS);
  if (problemIds.length === 0) return undefined;
  return {
    kind: "lesson",
    techniqueIds: [t.id],
    problemIds,
    minutes: LESSON_MINUTES + LESSON_PROBLEM_MINUTES * problemIds.length,
    reason: { code, expected: null, track: t.tracks[0] ?? null, detail },
  };
}

/**
 * At most one lesson a day. A technique already being learned is continued; otherwise a ready one (every prerequisite
 * mastered) that is not a sibling, in a shared track, of a technique first taught today.
 */
function nextLesson(state: State, today: Day, order: readonly Track[]): PlanItem | undefined {
  const techniques = state.content.techniques;
  const taughtToday = techniques.filter((t) => state.skills[t.id]?.taughtDay === today);
  const sibling = (id: string): boolean => {
    const mine = techniques.find((t) => t.id === id)?.tracks ?? [];
    return taughtToday.some((t) => t.id !== id && t.tracks.some((x) => mine.includes(x)));
  };
  const rank = (id: string): number => Math.min(...(techniques.find((t) => t.id === id)?.tracks ?? ["algebra" as Track]).map((x) => order.indexOf(x)));
  const learning = techniques.filter((t) => state.skills[t.id]?.status === "learning").sort((a, b) => ((state.skills[a.id]?.taughtDay ?? "") < (state.skills[b.id]?.taughtDay ?? "") ? -1 : a.id < b.id ? -1 : 1));
  const ready = techniques.filter((t) => state.skills[t.id]?.status === "ready" && !sibling(t.id)).sort((a, b) => rank(a.id) - rank(b.id) || (a.id < b.id ? -1 : 1));
  for (const t of [...learning, ...ready]) {
    const item = lessonFor(state, t.id, "lesson", state.skills[t.id]?.status === "learning" ? "continue the lesson: two correct in a row masters it" : "a new technique whose prerequisites you have mastered: a worked example, then up to 5 problems");
    if (item) return item;
  }
  return undefined;
}
