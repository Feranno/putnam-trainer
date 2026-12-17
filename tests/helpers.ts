import { readFileSync } from "node:fs";
import { bundledContent } from "../src/bundledContent.ts";
import type { Content } from "../src/content.ts";
import { loadFromText } from "../src/engine.ts";
import { parseJsonl, serializeLog } from "../src/log.ts";
import { replay } from "../src/replay.ts";
import type { AttemptEvent } from "../src/schema.ts";
import type { State } from "../src/state.ts";

/**
 * The shipped content without its Putnam catalog and per-technique practice: engine tests add the Putnam problems
 * their scenario needs, and a full archive or ladder would add halves, unlocked problems and frontier picks they do not mean.
 * Prerequisites are cleared because the engine tests predate the shipped graph and would otherwise meet lessons and
 * quizzes they do not mean; tests/weeks.test.ts and tests/graph.test.ts cover the graph, and weeks.test.ts the whole shipped content.
 */
export const content = (): Content => {
  const c = bundledContent();
  const practice = new RegExp(`^own-(${c.techniques.map((t) => t.id).join("|")})-\\d+$`);
  const keep = new Set(c.problems.filter((p) => p.source !== "putnam" && !practice.test(p.id)).map((p) => p.id));
  return {
    ...c,
    problems: c.problems.filter((p) => keep.has(p.id)),
    techniques: c.techniques.map((t) => ({
      ...t,
      prerequisites: [],
      ladder: Object.fromEntries(Object.entries(t.ladder).map(([r, ids]) => [r, ids.filter((i) => keep.has(i))])) as typeof t.ladder,
    })),
  };
};

export const fixtureText = (name: string): string => readFileSync(new URL(`../fixtures/${name}.jsonl`, import.meta.url), "utf8");
export const fixtureEvents = (name: string): AttemptEvent[] => {
  const p = parseJsonl(fixtureText(name));
  if (p.issues.length > 0) throw new Error(`fixture ${name} has bad lines`);
  return p.events;
};

/** The week-2 log with the player's added problems, as a loaded app would see it. */
export const week2State = (): State => replay([...fixtureEvents("added-problems"), ...fixtureEvents("week2")], content());
export const week2Text = (): string => fixtureText("added-problems") + fixtureText("week2");
export const loadWeek2 = () => loadFromText(week2Text(), content());

/** Builds a log one attempt at a time on a running clock, in the writer's local time (-08:00). */
export class Log {
  readonly events: AttemptEvent[] = [];
  private n = 0;
  private clock: number;
  constructor(startDay = "2026-12-07", startHour = 19) {
    this.clock = Date.parse(`${startDay}T${String(startHour).padStart(2, "0")}:00:00-08:00`);
  }
  private at(): string {
    const d = new Date(this.clock - 8 * 3_600_000);
    return d.toISOString().replace("Z", "").replace(/\.\d+$/, "") + "-08:00";
  }
  private next(p: string): string {
    return `${p}${String(++this.n).padStart(4, "0")}`;
  }
  tick(minutes: number): this {
    this.clock += minutes * 60_000;
    return this;
  }
  day(day: string, hour = 19): this {
    this.clock = Date.parse(`${day}T${String(hour).padStart(2, "0")}:00:00-08:00`);
    return this;
  }
  raw(e: Record<string, unknown>): this {
    const parsed = parseJsonl(JSON.stringify({ v: 1, id: this.next("x"), at: this.at(), ...e }) + "\n");
    if (parsed.events[0]) this.events.push(parsed.events[0]);
    else throw new Error(`invalid test event: ${JSON.stringify(parsed.issues)}`);
    return this;
  }
  add(type: string, rest: Record<string, unknown> = {}): string {
    const id = this.next("e");
    this.raw({ id, type, ...rest });
    return id;
  }
  settings(settings: Record<string, unknown>): this {
    this.add("settings.changed", { settings });
    return this;
  }
  addProblem(problem: Record<string, unknown>): this {
    this.add("problem.added", { problem: { source: "own", where: "test", kind: "answer", techniques: [], ...problem } });
    return this;
  }
  /** One finished attempt: hints are [level, minutes after start] pairs; `minutes` is the finish time. */
  attempt(problemId: string, o: { mode?: string; hints?: [number, number][]; minutes?: number; outcome?: string; selfGrade?: number; missType?: string; idea?: number } = {}): string {
    const id = this.add("attempt.started", { problemId, mode: o.mode ?? "learn" });
    const start = this.clock;
    if (o.idea !== undefined) {
      this.clock = start + o.idea * 60_000;
      this.add("idea.marked", { attemptId: id });
    }
    for (const [level, m] of o.hints ?? []) {
      this.clock = start + m * 60_000;
      this.add("hint.revealed", { attemptId: id, level });
    }
    this.clock = start + (o.minutes ?? 20) * 60_000;
    this.add("attempt.finished", {
      attemptId: id,
      outcome: o.outcome ?? "solved",
      ...(o.selfGrade !== undefined ? { selfGrade: o.selfGrade } : {}),
      ...(o.missType ? { missType: o.missType } : {}),
    });
    this.clock += 5 * 60_000;
    return id;
  }
  /** Four completed proofs graded 8: the gate that L4 and the weekly session wait for. */
  openProofGate(): this {
    for (const p of ["own-proof-01", "own-proof-02", "own-proof-03", "own-proof-04"]) this.attempt(p, { selfGrade: 8, minutes: 20 });
    return this;
  }
  journal(attemptId: string, memoryTag: string, firstMove = "Try small cases"): this {
    this.add("journal.saved", { attemptId, firstMove, failedIdea: "none", keyLemma: "none", tool: "none", memoryTag, explainIt: "explained" });
    return this;
  }
  text(): string {
    return serializeLog(this.events);
  }
  state(): State {
    return replay(this.events, content());
  }
}
