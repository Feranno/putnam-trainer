import type { Problem } from "./content.ts";
import { QUIZ_MAX_PROBLEMS, QUIZ_MIN_PROBLEMS, QUIZ_XP } from "./rules.ts";
import type { QuizRecord, State } from "./state.ts";
import { xpEntries } from "./xp.ts";

export const isQuizPacketId = (id: string): boolean => id.startsWith("quiz-");

export interface QuizStatus {
  /** XP earned after the last quiz started (all XP before the first quiz). */
  xpSince: number;
  due: boolean;
  last?: QuizRecord;
}

export function quizStatus(state: State): QuizStatus {
  const last = state.quizzes[state.quizzes.length - 1];
  const from = last ? Date.parse(last.startedAt) : -Infinity;
  const xpSince = xpEntries(state).filter((e) => Date.parse(e.at) > from).reduce((n, e) => n + e.xp, 0);
  return { xpSince, due: xpSince >= QUIZ_XP, ...(last ? { last } : {}) };
}

/**
 * Four or five problems over the techniques mastered since the last quiz (all mastered ones before the first):
 * ladder.choose problems first, then other unattempted problems using the technique, one per technique in turn.
 * Undefined when fewer than four can be found.
 */
export function buildQuiz(state: State): { problemIds: string[]; techniqueIds: string[] } | undefined {
  const last = state.quizzes[state.quizzes.length - 1];
  const since = last ? Date.parse(last.startedAt) : -Infinity;
  const techniques = state.content.techniques
    .filter((t) => {
      const sk = state.skills[t.id];
      return sk?.status === "mastered" && sk.masteredAt !== undefined && Date.parse(sk.masteredAt) > since;
    })
    .sort((a, b) => Date.parse(state.skills[b.id]?.masteredAt ?? "") - Date.parse(state.skills[a.id]?.masteredAt ?? "") || (a.id < b.id ? -1 : 1));
  // A quiz keeps to what the plan could serve: the problem's level node is open on one of its tracks, and Putnam waits for the proof gate.
  const nodeOpen = (p: Problem): boolean => p.tracks.some((t) => state.nodes.some((n) => n.track === t && n.level === p.level && (n.status === "unlocked" || n.status === "passed")));
  const allowed = (p: Problem): boolean => !p.exam && nodeOpen(p) && (state.proofGate.open || p.source !== "putnam");
  const queues = techniques.map((t) => {
    const choose = t.ladder.choose.flatMap((id) => (state.catalog[id] && allowed(state.catalog[id] as Problem) ? [state.catalog[id] as Problem] : []));
    const rest = Object.values(state.catalog)
      .filter((p) => allowed(p) && p.techniques.includes(t.id) && !t.ladder.choose.includes(p.id) && !state.byProblem[p.id]?.length)
      .sort((a, b) => a.rating - b.rating || (a.id < b.id ? -1 : 1));
    return { id: t.id, problems: [...choose, ...rest] };
  });
  const ids: string[] = [];
  const covered: string[] = [];
  for (let round = 0; ids.length < QUIZ_MAX_PROBLEMS; round++) {
    let any = false;
    for (const q of queues) {
      if (ids.length >= QUIZ_MAX_PROBLEMS) break;
      const p = q.problems.filter((x) => !ids.includes(x.id))[0];
      if (!p) continue;
      any = true;
      ids.push(p.id);
      if (!covered.includes(q.id)) covered.push(q.id);
    }
    if (!any || round > 50) break;
  }
  return ids.length >= QUIZ_MIN_PROBLEMS ? { problemIds: ids, techniqueIds: covered } : undefined;
}
