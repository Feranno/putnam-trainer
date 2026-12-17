import katex from "katex";
import { Rating, createEmptyCard, type Card } from "ts-fsrs";
import { scheduler } from "../cards.ts";
import { addDays, dayOf, type Day } from "../dates.ts";
import type { Track } from "../rules.ts";
import type { LatexDrilled } from "./extras.ts";

export type RenderResult = { ok: true; mathml: string } | { ok: false; message: string };

/** KaTeX's MathML with its source annotation and spacing removed, so two spellings of one expression compare equal. */
export function normalizedMathml(tex: string): RenderResult {
  try {
    const raw = katex.renderToString(tex, { output: "mathml", throwOnError: true, displayMode: false, strict: "ignore" });
    const mathml = raw
      .replace(/<annotation[\s\S]*?<\/annotation>/g, "")
      .replace(/>\s+</g, "><")
      .replace(/\s+/g, " ")
      .trim();
    return { ok: true, mathml };
  } catch (e) {
    return { ok: false, message: (e as Error).message.replace(/^KaTeX parse error:\s*/, "") };
  }
}

export function sameMath(target: string, answer: string): boolean {
  const a = normalizedMathml(target);
  const b = normalizedMathml(answer);
  return a.ok && b.ok && a.mathml === b.mathml;
}

/** Whether a $ delimiter is unmatched or a brace count is off in what has been typed: a hint shown while typing, not a block. */
export function braceNote(tex: string): string | undefined {
  let depth = 0;
  for (let i = 0; i < tex.length; i++) {
    const c = tex[i];
    if (c === "\\") {
      i++;
      continue;
    }
    if (c === "{") depth++;
    if (c === "}") depth--;
    if (depth < 0) return "A closing brace has no opening brace.";
  }
  return depth > 0 ? `${depth} opening brace${depth === 1 ? " is" : "s are"} not closed.` : undefined;
}

export interface Drill {
  id: string;
  name: string;
  needs: string[];
  /** Commands the editor's snippet bar offers until this drill is mastered. */
  snippets: { label: string; tex: string }[];
  /** Each target is shown rendered; the learner types the LaTeX for it. `template` has one blank, marked `\\square`. */
  targets: { tex: string; template: string }[];
  tracks: Track[];
}

export const DRILLS: readonly Drill[] = [
  {
    id: "fractions-powers",
    name: "Fractions and powers",
    needs: [],
    tracks: ["algebra", "analysis", "geometry"],
    snippets: [
      { label: "fraction", tex: "\\frac{a}{b}" },
      { label: "power", tex: "x^{n}" },
      { label: "root", tex: "\\sqrt{x}" },
    ],
    targets: [
      { tex: "\\frac{x^{2}+1}{2x}", template: "\\frac{\\square}{2x}" },
      { tex: "\\sqrt{a^{2}+b^{2}}", template: "\\sqrt{\\square}" },
      { tex: "2^{n+1}-1", template: "2^{\\square}-1" },
    ],
  },
  {
    id: "sums-products",
    name: "Sums and products",
    needs: ["fractions-powers"],
    tracks: ["algebra", "combinatorics", "analysis"],
    snippets: [
      { label: "sum", tex: "\\sum_{k=1}^{n} a_k" },
      { label: "product", tex: "\\prod_{k=1}^{n} a_k" },
      { label: "binomial", tex: "\\binom{n}{k}" },
    ],
    targets: [
      { tex: "\\sum_{k=1}^{n} k^{2}", template: "\\sum_{k=1}^{\\square} k^{2}" },
      { tex: "\\prod_{k=1}^{n}\\left(1+\\frac{1}{k}\\right)", template: "\\prod_{k=1}^{n}\\left(1+\\square\\right)" },
      { tex: "\\binom{n}{k}=\\frac{n!}{k!(n-k)!}", template: "\\binom{n}{k}=\\frac{n!}{\\square}" },
    ],
  },
  {
    id: "cases-aligned",
    name: "Cases and aligned lines",
    needs: ["sums-products"],
    tracks: ["algebra", "combinatorics", "number-theory"],
    snippets: [
      { label: "cases", tex: "\\begin{cases} a & x>0 \\\\ b & x\\le 0 \\end{cases}" },
      { label: "aligned", tex: "\\begin{aligned} a &= b \\\\ &= c \\end{aligned}" },
    ],
    targets: [
      { tex: "f(x)=\\begin{cases} x & x\\ge 0 \\\\ -x & x<0 \\end{cases}", template: "f(x)=\\begin{cases} x & x\\ge 0 \\\\ \\square & x<0 \\end{cases}" },
      { tex: "\\begin{aligned} a+b &= c \\\\ a &= c-b \\end{aligned}", template: "\\begin{aligned} a+b &= c \\\\ a &= \\square \\end{aligned}" },
    ],
  },
  {
    id: "matrices",
    name: "Matrices",
    needs: ["fractions-powers"],
    tracks: ["linear-algebra"],
    snippets: [
      { label: "matrix", tex: "\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}" },
      { label: "determinant", tex: "\\det A" },
    ],
    targets: [
      { tex: "\\begin{pmatrix} 1 & 0 \\\\ 0 & 1 \\end{pmatrix}", template: "\\begin{pmatrix} 1 & 0 \\\\ \\square & 1 \\end{pmatrix}" },
      { tex: "\\det\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}=ad-bc", template: "\\det\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}=\\square" },
    ],
  },
  {
    id: "congruences-floor",
    name: "Congruences, floor and divisibility",
    needs: [],
    tracks: ["number-theory"],
    snippets: [
      { label: "congruence", tex: "a \\equiv b \\pmod{n}" },
      { label: "floor", tex: "\\lfloor x \\rfloor" },
      { label: "divides", tex: "a \\mid b" },
    ],
    targets: [
      { tex: "a^{2} \\equiv 1 \\pmod{8}", template: "a^{2} \\equiv 1 \\pmod{\\square}" },
      { tex: "\\left\\lfloor \\frac{n}{2} \\right\\rfloor", template: "\\left\\lfloor \\frac{n}{\\square} \\right\\rfloor" },
      { tex: "p \\mid a b \\Rightarrow p \\mid a \\text{ or } p \\mid b", template: "p \\mid a b \\Rightarrow p \\mid a \\text{ or } p \\mid \\square" },
    ],
  },
  {
    id: "sets-quantifiers",
    name: "Sets and quantifiers",
    needs: [],
    tracks: ["analysis", "geometry", "combinatorics"],
    snippets: [
      { label: "for all", tex: "\\forall x \\in S" },
      { label: "exists", tex: "\\exists x" },
      { label: "set", tex: "\\{x : x>0\\}" },
    ],
    targets: [
      { tex: "\\forall \\varepsilon>0\\ \\exists \\delta>0", template: "\\forall \\varepsilon>0\\ \\exists \\square>0" },
      { tex: "A \\subseteq B \\Rightarrow A \\cap B = A", template: "A \\subseteq B \\Rightarrow A \\cap B = \\square" },
    ],
  },
];

export const drillById = (id: string): Drill | undefined => DRILLS.find((d) => d.id === id);

export interface DrillState {
  tries: number;
  correct: number;
  /** Consecutive correct answers; two master a drill. */
  streak: number;
  mastered: boolean;
  /** When a mastered drill is next due; null until it is mastered. */
  due: Day | null;
  card: Card;
}

export const DRILL_STREAK = 2;

/** Reduces the screens-side drill events to a state per drill. A mastered drill comes back on an FSRS schedule. */
export function latexReplay(drills: readonly LatexDrilled[]): Record<string, DrillState> {
  const out = Object.create(null) as Record<string, DrillState>;
  for (const d of DRILLS) out[d.id] = { tries: 0, correct: 0, streak: 0, mastered: false, due: null, card: createEmptyCard(new Date(0)) };
  for (const e of drills) {
    const s = out[e.drillId];
    if (!s) continue;
    s.tries++;
    // A copy of the worked example only advances the scaffold to the template; it is never one of the correct answers that master a drill.
    if (e.example) continue;
    // A correct notation check at placement is one real try that shows the notation is known.
    if (e.diagnostic && e.correct) {
      s.correct++;
      s.streak = DRILL_STREAK;
    } else if (e.correct) {
      s.correct++;
      s.streak++;
    } else s.streak = 0;
    if (!s.mastered && s.streak >= DRILL_STREAK) {
      s.mastered = true;
      s.card = createEmptyCard(new Date(e.at));
    }
    if (s.mastered) {
      const next = scheduler.next(s.card, new Date(e.at), e.correct ? Rating.Good : Rating.Again).card;
      s.card = next;
      s.due = e.correct ? addDays(dayOf(e.at), Math.max(1, next.scheduled_days)) : dayOf(e.at);
    }
  }
  return out;
}

/** A drill can be started when every drill it needs is mastered. */
export const drillReady = (d: Drill, st: Record<string, DrillState>): boolean => d.needs.every((n) => st[n]?.mastered);

export const nextTarget = (d: Drill, s: DrillState): { tex: string; template: string } => d.targets[s.tries % d.targets.length] as { tex: string; template: string };

/** The drills a problem's notation draws on that are not yet mastered, in teaching order. */
export function drillsForProblem(tracks: readonly Track[], st: Record<string, DrillState>): Drill[] {
  return DRILLS.filter((d) => d.tracks.some((t) => tracks.includes(t)) && !st[d.id]?.mastered);
}

/** Mastered drills that are due by `today`, at most `max` a day. */
export function dueDrills(st: Record<string, DrillState>, today: Day, max = 3): Drill[] {
  return DRILLS.filter((d) => st[d.id]?.mastered && (st[d.id]?.due ?? today) <= today).slice(0, max);
}
