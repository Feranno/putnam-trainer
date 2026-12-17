import { readFileSync } from "node:fs";
import { loadContent, type Content } from "../src/content.ts";
import { pickPaper } from "../src/exams.ts";
import { CORE_TRACKS, priorRating, type Hat, type Track } from "../src/rules.ts";
import { examFixture } from "./examFixture.ts";
import { loadFromText } from "../src/engine.ts";
import { parseJsonl, serializeLog } from "../src/log.ts";
import { replay } from "../src/replay.ts";
import type { AttemptEvent } from "../src/schema.ts";
import type { State } from "../src/state.ts";

/**
 * The small engine fixture (tests/fixtures/engine-content): the kernel's original catalog with no prerequisite edges.
 * Engine tests need exact problems and ratings, so they never read the shipped catalog; tests/weeks.test.ts does.
 */
export const content = (): Content => {
  const dir = new URL("./fixtures/engine-content/", import.meta.url);
  const read = (name: string): [string, string] => [`/content/${name}`, readFileSync(new URL(name, dir), "utf8")];
  return loadContent({ ...Object.fromEntries(["roadmap.yaml", "techniques.yaml", "problems/own.yaml", "problems/putnam.yaml"].map(read)), ...examFixture().files });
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
  attempt(problemId: string, o: { mode?: string; hints?: [number, number][]; minutes?: number; outcome?: string; selfGrade?: number; missType?: string; idea?: number; stuckOn?: string } = {}): string {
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
      ...(o.stuckOn ? { stuckOn: o.stuckOn } : {}),
    });
    this.clock += 5 * 60_000;
    return id;
  }
  /**
   * A placement that puts every track in `tracks` at `level`: one solved placement problem each, then the packet is
   * finished. Nodes up to that level open without hats, as they do for a learner who placed.
   */
  placeAt(level: number, tracks: readonly Track[] = CORE_TRACKS): this {
    const ids = tracks.map((t) => `own-place-${t}-${level}`);
    tracks.forEach((t, i) => this.addProblem({ id: ids[i], label: `Placement ${t} ${level}`, tracks: [t], level, rating: priorRating(level) }));
    const packetId = `placement-${level}`;
    this.add("packet.started", { packetId, kind: "placement", problemIds: ids });
    for (const id of ids) this.attempt(id, { mode: "placement", minutes: 10 });
    this.add("packet.finished", { packetId, minutes: 40 });
    return this;
  }
  /** Takes the hat's exam on the paper the app would pick: `correct` problems solved, the rest answered wrongly, a minute each. */
  exam(hat: Hat, correct = Infinity): string {
    const state = this.state();
    const paper = pickPaper(state, hat);
    if (!paper) throw new Error(`no paper for ${hat}`);
    const packetId = this.next("exam-");
    this.add("packet.started", { packetId, kind: "exam", hat, paperId: paper.id, problemIds: paper.problemIds });
    paper.problemIds.forEach((pid, i) => {
      const id = this.add("attempt.started", { problemId: pid, mode: "exam" });
      this.tick(1);
      const proof = state.catalog[pid]?.kind === "proof";
      this.add("attempt.finished", { attemptId: id, outcome: i < correct ? "solved" : "partial", ...(proof ? { selfGrade: i < correct ? 10 : 0 } : {}) });
    });
    this.add("packet.finished", { packetId });
    this.tick(5);
    return packetId;
  }
  /** Places at the level the hat needs and passes its exam with every problem right. */
  earnHat(hat: Hat): this {
    const opens = (["genin", "chunin", "jonin", "kage"].indexOf(hat) + 1) * 2;
    this.placeAt(opens);
    this.exam(hat);
    return this;
  }
  /** Four completed proofs graded 8: the gate that L7 and the weekly session wait for. */
  openProofGate(proofs: readonly string[] = ["own-proof-01", "own-proof-02", "own-proof-03", "own-proof-04"]): this {
    for (const p of proofs) this.attempt(p, { selfGrade: 8, minutes: 20 });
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

/** Four written proofs of the shipped content below level 7, one per core track, for tests that mount the shipped catalog. */
export const SHIPPED_GATE_PROOFS = ["chen-otis-22", "lerma-train-3-24", "chen-otis-96", "zhao-pop-06"] as const;
