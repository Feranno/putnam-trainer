import { findInlineEnd } from "./math.ts";
import { idFor, labelsFor } from "./numbering.ts";

/** One problem of a yearly archive file, converted to Markdown with `$...$` and `$$...$$` KaTeX math. */
export interface ParsedStatement {
  id: string;
  /** The letter and number as the competition prints them, such as "A1" (the 1985-1993 files write "A--1"). */
  label: string;
  markdown: string;
  /** True when the TeX holds a diagram or picture that the Markdown can only point to. */
  figure: boolean;
}

export class TexError extends Error {
  override name = "TexError";
}

/** The 2020 competition was postponed by the pandemic and held on February 20, 2021; its file is dated then. */
const HELD_IN: Record<number, number | undefined> = { 2020: 2021 };

const FIGURE = "\u0001FIGURE\u0001";
export const FIGURE_NOTE = "*[A figure belongs here. This copy leaves it out; see the problem PDF.]*";

/**
 * Converts one yearly TeX file (`YYYY.tex`, never the solutions file) into statements keyed `putnam-YYYY-xN`.
 * Fails, naming the year and problem, on anything it does not recognise, so wrong text is never stored.
 */
export function parseYearTex(tex: string, year: number): ParsedStatement[] {
  const where = (label: string): string => `Putnam ${year}${label ? ` ${label}` : ""}`;
  if (!tex.trimStart().startsWith("\\documentclass")) throw new TexError(`${where("")}: the file is not TeX (an error page or an HTML copy?)`);
  const titleYear = /\\title\{[^]*?\}/.exec(tex)?.[0].match(/\b(19|20)\d\d\b/g)?.at(-1);
  const held = HELD_IN[year] ?? year;
  if (titleYear !== String(held)) throw new TexError(`${where("")}: the file's title names year ${titleYear ?? "none"}, expected ${held}`);

  const clean = stripComments(tex);
  const docStart = clean.indexOf("\\begin{document}");
  const end = clean.lastIndexOf("\\end{itemize}");
  if (docStart < 0 || end < 0) throw new TexError(`${where("")}: no document body with an itemize list of problems`);
  const macros = readMacros(clean.slice(0, end), where(""));
  const body = clean.slice(docStart, end);

  const listStart = body.indexOf("\\begin{itemize}");
  if (listStart < 0) throw new TexError(`${where("")}: no itemize list of problems`);
  const { items, before } = splitItems(body.slice(listStart + "\\begin{itemize}".length));
  if (before.trim() !== "") throw new TexError(`${where("")}: text before the first problem`);
  // Every top-level item must be a printed label, and the labels must be exactly this year's, in order.
  const found = items.map((it) => /^([A-D])\s*-*\s*([1-6])$/.exec(it.label ?? "")?.slice(1).join("") ?? `"${it.label ?? "unlabelled item"}"`);
  const expected = labelsFor(year);
  if (found.join(",") !== expected.join(",")) throw new TexError(`${where("")}: found problems [${found.join(", ")}], expected [${expected.join(", ")}] in order`);

  return items.map((it, i) => {
    const label = expected[i]!;
    try {
      const { markdown, figure } = convertProblem(expandMacros(it.text, macros));
      if (markdown.trim() === "") throw new TexError("empty statement");
      return { id: idFor(year, label), label, markdown, figure };
    } catch (e) {
      throw new TexError(`${where(label)}: ${(e as Error).message}`);
    }
  });
}

function stripComments(s: string): string {
  return s.replace(/(^|[^\\])%.*$/gm, "$1");
}

function readMacros(text: string, where: string): Map<string, string> {
  const macros = new Map<string, string>();
  const re = /\\newcommand\s*\{\\([A-Za-z]+)\}(\[\d+\])?\s*/g;
  for (const m of text.matchAll(re)) {
    if (m[2]) throw new TexError(`${where}: \\newcommand{\\${m[1]}} takes arguments, which the converter does not expand`);
    const open = m.index + m[0].length;
    const close = matchBrace(text, open);
    macros.set(m[1]!, text.slice(open + 1, close));
  }
  return macros;
}

function expandMacros(s: string, macros: Map<string, string>): string {
  let out = s;
  for (const [name, body] of macros) out = out.replace(new RegExp(`\\\\${name}(?![A-Za-z])`, "g"), () => body);
  return out;
}

/** Index of the `}` matching the `{` at `open`. */
function matchBrace(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (c === "\\") i++;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i;
  }
  throw new TexError("unbalanced braces");
}

// ---------- blocks ----------

type Block = { kind: "p"; text: string } | { kind: "math"; tex: string } | { kind: "list"; items: { marker: string; body: Block[] }[] };

const DISPLAY_ENVS: Record<string, string | undefined> = {
  "align*": "aligned",
  "align": "aligned",
  "gather*": "gathered",
  "gather": "gathered",
  "equation*": undefined,
  "equation": undefined,
  "displaymath": undefined,
};
const FIGURE_ENVS = ["picture", "tikzpicture"];
const WRAPPER_ENVS = ["center", "verse", "quote"];

function convertProblem(raw: string): { markdown: string; figure: boolean } {
  const withFigures = markFigures(raw);
  const figure = withFigures.includes(FIGURE);
  const blocks = convertBody(withFigures);
  return { markdown: render(blocks).trim(), figure };
}

/** Pictures cannot be rebuilt in Markdown; a marker keeps their place. */
function markFigures(s: string): string {
  let out = s;
  const pictureInDisplay = new RegExp(`\\\\\\[(?:(?!\\\\\\]).)*?\\\\begin\\{(?:${FIGURE_ENVS.join("|")})\\}.*?\\\\end\\{(?:${FIGURE_ENVS.join("|")})\\}.*?\\\\\\]`, "gs");
  out = out.replace(pictureInDisplay, `\n\n${FIGURE}\n\n`);
  for (const env of FIGURE_ENVS) out = out.replace(new RegExp(`\\\\begin\\{${env}\\}.*?\\\\end\\{${env}\\}`, "gs"), `\n\n${FIGURE}\n\n`);
  return out.replace(/\\includegraphics(\[[^\]]*\])?\{[^}]*\}/g, `\n\n${FIGURE}\n\n`);
}

function convertBody(src: string): Block[] {
  const blocks: Block[] = [];
  let run = "";
  const flush = (): void => {
    for (const part of run.split(/\n[ \t]*\n/)) {
      if (part.includes(FIGURE)) {
        const rest = part.split(FIGURE).join("").trim();
        if (rest !== "") blocks.push({ kind: "p", text: inline(rest) });
        blocks.push({ kind: "p", text: FIGURE_NOTE });
      } else if (part.trim() !== "") blocks.push({ kind: "p", text: inline(part) });
    }
    run = "";
  };

  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (c === "\\") {
      const env = /^\\begin\{([a-z*]+)\}/.exec(src.slice(i, i + 40));
      if (src.startsWith("\\[", i)) {
        const e = src.indexOf("\\]", i + 2);
        if (e < 0) throw new TexError("unclosed \\[");
        flush();
        blocks.push({ kind: "math", tex: mathBody(src.slice(i + 2, e)) });
        i = e + 2;
      } else if (env) {
        const name = env[1]!;
        const close = findEnd(src, i, name);
        const inner = src.slice(i + env[0].length, close);
        const after = close + `\\end{${name}}`.length;
        if (name in DISPLAY_ENVS) {
          flush();
          const wrap = DISPLAY_ENVS[name];
          blocks.push({ kind: "math", tex: wrap ? `\\begin{${wrap}}\n${mathBody(inner)}\n\\end{${wrap}}` : mathBody(inner) });
        } else if (name === "itemize" || name === "enumerate") {
          flush();
          blocks.push(convertList(inner, name === "enumerate"));
        } else if (WRAPPER_ENVS.includes(name)) {
          flush();
          blocks.push(...convertBody(inner));
        } else if (name === "tabular") {
          flush();
          const table = tabularToArray(inner);
          blocks.push({ kind: "math", tex: table.tex });
          if (table.note) blocks.push({ kind: "p", text: table.note });
        } else throw new TexError(`unsupported environment ${name}`);
        i = after;
      } else {
        run += src.slice(i, i + 2);
        i += 2;
      }
    } else if (c === "$") {
      const display = src[i + 1] === "$";
      if (display) {
        const e = src.indexOf("$$", i + 2);
        if (e < 0) throw new TexError("unclosed $$");
        flush();
        blocks.push({ kind: "math", tex: mathBody(src.slice(i + 2, e)) });
        i = e + 2;
      } else {
        const e = findInlineEnd(src, i + 1);
        if (e < 0) throw new TexError("unclosed $");
        run += src.slice(i, e + 1);
        i = e + 1;
      }
    } else {
      run += c;
      i++;
    }
  }
  flush();
  return blocks;
}

/** Index of the `\end{name}` that closes the `\begin{name}` at `from`, counting nested copies of the same environment. */
function findEnd(s: string, from: number, name: string): number {
  const open = `\\begin{${name}}`;
  const close = `\\end{${name}}`;
  let depth = 0;
  for (let i = from; i < s.length; i++) {
    if (s.startsWith(open, i)) depth++;
    else if (s.startsWith(close, i) && --depth === 0) return i;
  }
  throw new TexError(`\\begin{${name}} is never closed`);
}

/** The items at the top of a list body (nested environments stay inside their item), and any text before the first. */
function splitItems(inner: string): { items: { label: string | undefined; text: string }[]; before: string } {
  const items: { label: string | undefined; text: string }[] = [];
  let depth = 0;
  let cur: { label: string | undefined; from: number } | undefined;
  let before = inner;
  const closeItem = (to: number): void => {
    if (cur) items.push({ label: cur.label, text: inner.slice(cur.from, to) });
  };
  for (let i = 0; i < inner.length; i++) {
    if (inner.startsWith("\\begin{", i)) depth++;
    else if (inner.startsWith("\\end{", i)) depth--;
    else if (depth === 0 && inner.startsWith("\\item", i) && !/[A-Za-z]/.test(inner[i + 5] ?? "")) {
      if (!cur) before = inner.slice(0, i);
      closeItem(i);
      let from = i + 5;
      let label: string | undefined;
      const lm = /^\s*\[([^\]]*)\]/.exec(inner.slice(from));
      if (lm) {
        label = lm[1]!.trim();
        from += lm[0].length;
      }
      cur = { label, from };
    }
  }
  closeItem(inner.length);
  return { items, before };
}

/**
 * A list item's Markdown marker is always "- " or "N. " so nested content indents by the marker's width, which
 * is what the renderer removes; a printed label such as (i) leads the item's first paragraph instead.
 */
function convertList(inner: string, ordered: boolean): Block {
  const { items } = splitItems(inner);
  if (items.length === 0) throw new TexError("a list with no items");
  let n = 0;
  return {
    kind: "list",
    items: items.map((it) => {
      n++;
      const marker = it.label !== undefined || !ordered ? "- " : `${n}. `;
      const body = convertBody(it.text);
      if (it.label !== undefined) {
        const label = inline(it.label);
        const first = body[0];
        if (first?.kind === "p") first.text = `${label} ${first.text}`;
        else body.unshift({ kind: "p", text: label });
      }
      return { marker, body };
    }),
  };
}

/** Tidies TeX that sits between `\[` and `\]`: no blank lines; KaTeX has no `\parbox` or `\mbox`, so both become `\text`. */
function mathBody(s: string): string {
  return s.replace(/\\parbox\s*\{[^}]*\}\s*\{/g, "\\text{").replace(/\\mbox\s*\{/g, "\\text{").replace(/\n[ \t]*\n/g, "\n").trim();
}

/**
 * The one table in the archive (the weights of 2013 A6) becomes a KaTeX array. KaTeX has no \multicolumn, so a
 * cell spanning n columns sits in the first of its n and the others are empty. That alone would assign a heading to
 * one cell, so a note after the table says which columns and rows each spanning heading covers in the source.
 */
function spanCell(n: number, cell: string): string {
  return Array.from({ length: n }, (_, i) => (i === 0 ? cell : "")).join(" & ");
}

const MULTICOLUMN = /\\multicolumn\s*\{(\d+)\}\s*\{[^}]*\}\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g;
const MULTIROW = /\\multirow\s*\{(\d+)\}\s*\{[^}]*\}\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g;
const range = (from: number, count: number, unit: string): string => (count === 1 ? `${unit} ${from}` : `${unit}s ${from}-${from + count - 1}`);

/** One sentence naming the columns and rows each spanning heading of a table covers, or "" when none spans. */
function spanNote(body: string): string {
  const rows = body.replace(/\\hline/g, "").split("\\\\").map((r) => r.trim()).filter((r) => r !== "");
  const notes: string[] = [];
  rows.forEach((row, r) => {
    let col = 1;
    for (const cell of row.split("&")) {
      const wide = [...cell.matchAll(MULTICOLUMN)][0];
      const width = wide ? Number(wide[1]) : 1;
      const inside = wide ? wide[2]! : cell;
      const tall = [...inside.matchAll(MULTIROW)][0];
      const height = tall ? Number(tall[1]) : 1;
      const text = (tall ? tall[2]! : inside).replace(/\$/g, "").trim();
      if (width > 1 || height > 1) {
        const where = [width > 1 ? range(col, width, "column") : "", height > 1 ? range(r + 1, height, "row") : ""].filter(Boolean).join(" and ");
        notes.push(`$${text}$ covers ${where}`);
      }
      col += width;
    }
  });
  return notes.length === 0 ? "" : `*[In the table, ${notes.join("; ")}.]*`;
}

function tabularToArray(inner: string): { tex: string; note: string } {
  const specEnd = matchBrace(inner, inner.indexOf("{"));
  const spec = inner.slice(inner.indexOf("{") + 1, specEnd);
  let body = inner.slice(specEnd + 1);
  const note = spanNote(body);
  body = body.replace(MULTICOLUMN, (_m, n: string, cell: string) => spanCell(Number(n), cell));
  body = body.replace(MULTIROW, (_m, _n: string, cell: string) => cell);
  body = body.replace(/\$/g, "");
  return { tex: `\\begin{array}{${spec}}\n${body.trim()}\n\\end{array}`, note };
}

// ---------- Markdown out ----------

function render(blocks: Block[]): string {
  return blocks
    .map((b) => {
      if (b.kind === "p") return b.text;
      if (b.kind === "math") return `$$\n${b.tex}\n$$`;
      return b.items
        .map((it) => {
          const pad = " ".repeat(it.marker.length);
          return (it.marker + render(it.body)).split("\n").map((l, i) => (i === 0 || l === "" ? l : pad + l)).join("\n");
        })
        .join("\n");
    })
    .join("\n\n");
}

// ---------- inline text ----------

const STYLE_COMMANDS: Record<string, [string, string] | undefined> = {
  emph: ["*", "*"],
  textit: ["*", "*"],
  textsl: ["*", "*"],
  textbf: ["**", "**"],
  textrm: ["", ""],
  mbox: ["", ""],
  text: ["", ""],
};
const STYLE_SWITCHES: Record<string, [string, string] | undefined> = { em: ["*", "*"], it: ["*", "*"], sl: ["*", "*"], bf: ["**", "**"], rm: ["", ""] };
const SPACES = new Set(["noindent", "quad", "qquad", "medskip", "smallskip", "bigskip", "par"]);

function escapeText(s: string): string {
  return s.replace(/[\\*_`$#]/g, "\\$&");
}

/** One paragraph of text and inline math: line breaks become spaces; list-like starts are protected. */
function inline(src: string): string {
  const out = inlineRaw(src).replace(/[ \t]*\n[ \t]*/g, " ").replace(/ {2,}/g, " ").trim();
  return out.replace(/^(\d+)\./, "$1\\.").replace(/^([-+])(\s)/, "\\$1$2");
}

function inlineRaw(src: string): string {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (c === "$") {
      const e = findInlineEnd(src, i + 1);
      if (e < 0) throw new TexError("unclosed $");
      out += `$${mathBody(src.slice(i + 1, e)).replace(/\n/g, " ")}$`;
      i = e + 1;
    } else if (c === "{") {
      const e = matchBrace(src, i);
      const group = src.slice(i + 1, e);
      const sw = /^\s*\\([a-z]+)(?![A-Za-z])/.exec(group);
      const style = sw ? STYLE_SWITCHES[sw[1]!] : undefined;
      out += style && sw ? wrap(inlineRaw(group.slice(sw[0].length)), style) : inlineRaw(group);
      i = e + 1;
    } else if (c === "}") {
      throw new TexError("unbalanced }");
    } else if (c === "~") {
      out += " ";
      i++;
    } else if (c === "-" && src.startsWith("---", i)) {
      out += "—";
      i += 3;
    } else if (c === "-" && src.startsWith("--", i)) {
      out += "–";
      i += 2;
    } else if (c === "`" && src.startsWith("``", i)) {
      out += "“";
      i += 2;
    } else if (c === "'" && src.startsWith("''", i)) {
      out += "”";
      i += 2;
    } else if (c === "`") {
      out += "‘";
      i++;
    } else if (c === "'") {
      out += "’";
      i++;
    } else if (c !== "\\") {
      out += /[*_#]/.test(c) ? `\\${c}` : c;
      i++;
    } else {
      const m = /^\\([A-Za-z]+)/.exec(src.slice(i, i + 30));
      if (!m) {
        const sym = src[i + 1] ?? "";
        if ("%&$#_{}".includes(sym)) out += escapeText(sym);
        else if (sym === "\\" || sym === "," || sym === " " || sym === ";" || sym === "!") out += " ";
        else if (sym === "-") out += "";
        else throw new TexError(`unsupported command \\${sym}`);
        i += 2;
        continue;
      }
      const name = m[1]!;
      i += m[0].length;
      if (SPACES.has(name)) {
        out += " ";
      } else if (name === "vspace" || name === "hspace") {
        i = matchBrace(src, src.indexOf("{", i)) + 1;
      } else if (name === "footnote") {
        const open = src.indexOf("{", i);
        const e = matchBrace(src, open);
        out += ` (note: ${inlineRaw(src.slice(open + 1, e)).trim()})`;
        i = e + 1;
      } else if (name === "textsuperscript") {
        const open = src.indexOf("{", i);
        const e = matchBrace(src, open);
        out += `$^{\\text{${src.slice(open + 1, e)}}}$`;
        i = e + 1;
      } else if (STYLE_COMMANDS[name]) {
        const open = src.indexOf("{", i);
        if (open < 0 || src.slice(i, open).trim() !== "") throw new TexError(`\\${name} without its argument`);
        const e = matchBrace(src, open);
        out += wrap(inlineRaw(src.slice(open + 1, e)), STYLE_COMMANDS[name]!);
        i = e + 1;
      } else throw new TexError(`unsupported command \\${name}`);
    }
  }
  return out;
}

function wrap(text: string, [open, close]: [string, string]): string {
  const t = text.trim();
  if (t === "" || open === "") return text;
  return `${open}${t}${close}`;
}
