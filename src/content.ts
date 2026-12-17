import { parse as parseYaml } from "yaml";
import { z } from "zod";
import {
  LEVEL_RATING_WINDOW,
  LEVELS,
  SOURCE_PREFIX,
  TRACKS,
  priorRating,
  type Level,
  type Track,
} from "./rules.ts";
import {
  problemFileSchema,
  roadmapSchema,
  techniqueFileSchema,
  type ProblemDef,
  type Roadmap,
  type Technique,
} from "./schema.ts";

export interface Problem extends ProblemDef {
  /** The prior rating: given directly, or derived from the AoPS difficulty. */
  rating: number;
}

export interface Content {
  roadmap: Roadmap;
  techniques: Technique[];
  problems: Problem[];
}

export class ContentError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`Content is invalid:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "ContentError";
    this.problems = problems;
  }
}

/** Tracks with no L1-L2 nodes: AMC and AIME have no calculus or linear algebra. */
export const ABSENT_NODES: ReadonlySet<string> = new Set([
  "analysis:1",
  "analysis:2",
  "linear-algebra:1",
  "linear-algebra:2",
]);
export const nodeKey = (track: Track, level: Level | number): string => `${track}:${level}`;

function fmt(file: string, e: z.ZodError): string[] {
  return e.issues.map((i) => `${file}: ${i.path.join(".") || "(root)"}: ${i.message}`);
}

function yamlOf(file: string, text: string, errors: string[]): unknown {
  try {
    return parseYaml(text);
  } catch (e) {
    errors.push(`${file}: not valid YAML: ${(e as Error).message}`);
    return undefined;
  }
}

/** Checks that need the roadmap and technique ids; shared with problems added through the log. */
export function checkProblem(
  p: Problem,
  absent: ReadonlySet<string>,
  techniqueIds: ReadonlySet<string>,
  where: string,
): string[] {
  const errors: string[] = [];
  if (!p.id.startsWith(SOURCE_PREFIX[p.source])) errors.push(`${where}: id must start with "${SOURCE_PREFIX[p.source]}" for source ${p.source}`);
  const [lo, hi] = LEVEL_RATING_WINDOW[p.level];
  if (p.rating < lo || p.rating > hi) {
    errors.push(`${where}: rating ${p.rating} is outside level ${p.level}'s window ${lo}-${hi}`);
  }
  for (const t of p.tracks) {
    if (absent.has(nodeKey(t, p.level))) errors.push(`${where}: ${t} has no node at level ${p.level}`);
  }
  for (const t of p.techniques) {
    if (!techniqueIds.has(t)) errors.push(`${where}: unknown technique "${t}"`);
  }
  return errors;
}

export function resolveProblem(p: ProblemDef): Problem {
  return { ...p, rating: p.rating ?? priorRating(p.difficulty ?? 1) };
}

/**
 * Builds validated content from file texts keyed by path
 * (roadmap.yaml, techniques.yaml, problems/<source>.yaml). Throws ContentError listing every problem.
 */
export function loadContent(files: Record<string, string>): Content {
  const errors: string[] = [];
  const entry = (suffix: string) => Object.entries(files).find(([k]) => k.endsWith(suffix));

  let roadmap: Roadmap | undefined;
  const rm = entry("/roadmap.yaml") ?? entry("roadmap.yaml");
  if (!rm) errors.push("roadmap.yaml is missing");
  else {
    const r = roadmapSchema.safeParse(yamlOf(rm[0], rm[1], errors));
    if (r.success) roadmap = r.data;
    else errors.push(...fmt(rm[0], r.error));
  }

  let techniques: Technique[] = [];
  const tf = entry("techniques.yaml");
  if (!tf) errors.push("techniques.yaml is missing");
  else {
    const r = techniqueFileSchema.safeParse(yamlOf(tf[0], tf[1], errors));
    if (r.success) techniques = r.data.techniques;
    else errors.push(...fmt(tf[0], r.error));
  }

  const problems: Problem[] = [];
  const problemSources = new Map<string, string>();
  for (const [file, text] of Object.entries(files)) {
    if (!/problems\/[^/]+\.yaml$/.test(file)) continue;
    const r = problemFileSchema.safeParse(yamlOf(file, text, errors));
    if (!r.success) {
      errors.push(...fmt(file, r.error));
      continue;
    }
    for (const raw of r.data.problems) {
      if (raw.source !== r.data.source) {
        errors.push(`${file}: ${raw.id} has source ${raw.source} but the file is for ${r.data.source}`);
      }
      const prior = problemSources.get(raw.id);
      if (prior) errors.push(`${file}: duplicate problem id ${raw.id} (also in ${prior})`);
      problemSources.set(raw.id, file);
      problems.push(resolveProblem(raw));
    }
  }

  const seenTech = new Set<string>();
  for (const t of techniques) {
    if (seenTech.has(t.id)) errors.push(`techniques.yaml: duplicate technique id ${t.id}`);
    seenTech.add(t.id);
  }

  if (roadmap) errors.push(...checkRoadmap(roadmap));
  const absent = new Set(roadmap?.nodes.filter((n) => n.absent).map((n) => nodeKey(n.track, n.level)));
  for (const p of problems) errors.push(...checkProblem(p, absent, seenTech, p.id));

  const problemIds = new Set(problems.map((p) => p.id));
  for (const t of techniques) {
    for (const [rung, ids] of Object.entries(t.ladder)) {
      for (const pid of ids) {
        if (!problemIds.has(pid)) errors.push(`techniques.yaml: ${t.id} ladder.${rung} names unknown problem ${pid}`);
      }
    }
  }

  for (const t of techniques) {
    for (const pre of t.prerequisites) {
      if (!seenTech.has(pre)) errors.push(`techniques.yaml: ${t.id} names unknown prerequisite ${pre}`);
      if (pre === t.id) errors.push(`techniques.yaml: ${t.id} lists itself as a prerequisite`);
    }
  }
  const cycle = prerequisiteCycle(techniques);
  if (cycle) errors.push(`techniques.yaml: prerequisites form a cycle: ${cycle.join(" -> ")}`);

  if (roadmap) {
    for (const id of roadmap.placement) {
      if (!problemIds.has(id)) errors.push(`roadmap.yaml: placement names unknown problem ${id}`);
    }
    if (new Set(roadmap.placement).size !== roadmap.placement.length) errors.push("roadmap.yaml: placement repeats a problem");
    const weeks = roadmap.weeks.map((w) => w.week);
    if (new Set(weeks).size !== weeks.length) errors.push("roadmap.yaml: a week is described twice");
  }

  if (errors.length > 0 || !roadmap) throw new ContentError(errors);
  return { roadmap, techniques, problems };
}

/** The first cycle found in the prerequisite graph, as a path that returns to its start, or undefined. */
export function prerequisiteCycle(techniques: readonly Technique[]): string[] | undefined {
  const edges = new Map(techniques.map((t) => [t.id, t.prerequisites]));
  const state = new Map<string, "open" | "done">();
  const path: string[] = [];
  const visit = (id: string): string[] | undefined => {
    if (state.get(id) === "done") return undefined;
    if (state.get(id) === "open") return [...path.slice(path.indexOf(id)), id];
    state.set(id, "open");
    path.push(id);
    for (const pre of edges.get(id) ?? []) {
      if (!edges.has(pre)) continue;
      const found = visit(pre);
      if (found) return found;
    }
    path.pop();
    state.set(id, "done");
    return undefined;
  };
  for (const id of edges.keys()) {
    const found = visit(id);
    if (found) return found;
  }
  return undefined;
}

function checkRoadmap(r: Roadmap): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const n of r.nodes) {
    const k = nodeKey(n.track, n.level);
    if (seen.has(k)) errors.push(`roadmap.yaml: duplicate node ${k}`);
    seen.add(k);
  }
  for (const t of TRACKS) {
    for (const l of LEVELS) {
      if (!seen.has(nodeKey(t, l))) errors.push(`roadmap.yaml: missing node ${nodeKey(t, l)}`);
    }
  }
  const absent = new Set(r.nodes.filter((n) => n.absent).map((n) => nodeKey(n.track, n.level)));
  for (const k of ABSENT_NODES) if (!absent.has(k)) errors.push(`roadmap.yaml: node ${k} must be marked absent`);
  for (const k of absent) if (!ABSENT_NODES.has(k)) errors.push(`roadmap.yaml: node ${k} must not be absent`);
  const levels = new Set(r.levels.map((l) => l.level));
  for (const l of LEVELS) if (!levels.has(l)) errors.push(`roadmap.yaml: missing level ${l}`);
  if (levels.size !== r.levels.length) errors.push("roadmap.yaml: duplicate level");
  const trackIds = new Set(r.tracks.map((t) => t.id));
  for (const t of TRACKS) if (!trackIds.has(t)) errors.push(`roadmap.yaml: missing track ${t}`);
  return errors;
}

