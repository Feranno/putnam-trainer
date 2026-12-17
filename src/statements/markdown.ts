import katex from "katex";
import { MathError, splitMath, type Piece } from "./math.ts";

// Not "strict": the archive's TeX uses commands such as \mbox in math, which KaTeX accepts but warns about.
// trust stays off so a statement can never produce a link or a style attribute.
const OPTIONS = { throwOnError: true, strict: "ignore", trust: false, output: "htmlAndMathml" } as const;

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Throws if KaTeX cannot render the TeX. */
export function renderMath(tex: string, display: boolean): string {
  return katex.renderToString(tex, { ...OPTIONS, displayMode: display });
}

/** Every math span of a statement that KaTeX rejects, with KaTeX's reason. An unclosed `$` counts as one. */
export function mathProblems(markdown: string): string[] {
  let pieces: Piece[];
  try {
    pieces = splitMath(markdown);
  } catch (e) {
    return [(e as MathError).message];
  }
  const bad: string[] = [];
  for (const p of pieces) {
    if (p.kind !== "math") continue;
    try {
      renderMath(p.tex, p.display);
    } catch (e) {
      bad.push(`${(e as Error).message} in ${p.tex.slice(0, 60).replace(/\s+/g, " ")}`);
    }
  }
  return bad;
}

/** Emphasis opened in one piece of text stays open across a math span, so `*see $x$ here*` is one emphasis. */
interface Emphasis {
  strong: boolean;
  em: boolean;
}

/** Text between math spans: escapes, `*em*` and `**strong**`; everything else is HTML-escaped. */
function inlineText(s: string, st: Emphasis): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === "\\" && i + 1 < s.length && /[!-/:-@[-`{-~]/.test(s[i + 1]!)) {
      out += esc(s[++i]!);
    } else if (c === "*" && s[i + 1] === "*") {
      out += st.strong ? "</strong>" : "<strong>";
      st.strong = !st.strong;
      i++;
    } else if (c === "*") {
      out += st.em ? "</em>" : "<em>";
      st.em = !st.em;
    } else out += esc(c);
  }
  return out;
}

const closeEmphasis = (st: Emphasis): string => (st.em ? "</em>" : "") + (st.strong ? "</strong>" : "");

/** One paragraph or list item's inline content. A span KaTeX rejects is shown as its source text. */
export function renderInline(s: string): string {
  const st: Emphasis = { strong: false, em: false };
  let pieces: Piece[];
  try {
    pieces = splitMath(s);
  } catch {
    const out = inlineText(s.replace(/\$/g, "\\$"), st);
    return out + closeEmphasis(st);
  }
  const out = pieces
    .map((p) => {
      if (p.kind === "text") return inlineText(p.text, st);
      try {
        return renderMath(p.tex, p.display);
      } catch {
        return `<code>${esc(p.display ? `$$${p.tex}$$` : `$${p.tex}$`)}</code>`;
      }
    })
    .join("");
  return out + closeEmphasis(st);
}

const BULLET = /^(- |\d+\. )/;

/**
 * Renders the statement Markdown the importer writes: paragraphs, `-` and `1.` lists whose items may hold blocks,
 * display math between `$$` lines, emphasis and inline math. It is not general Markdown, and it never passes
 * HTML through.
 */
export function renderMarkdown(md: string): string {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.trim() === "") {
      i++;
    } else if (line.trim() === "$$") {
      const body: string[] = [];
      i++;
      while (i < lines.length && lines[i]!.trim() !== "$$") body.push(lines[i++]!);
      i++;
      out.push(`<div class="display">${renderInline(`$$${body.join("\n")}$$`)}</div>`);
    } else if (BULLET.test(line)) {
      const ordered = /^\d/.test(line);
      const items: string[] = [];
      // A change between "- " and "1. " ends the list: a bulleted and a numbered list are two lists.
      while (i < lines.length && BULLET.test(lines[i]!) && /^\d/.test(lines[i]!) === ordered) {
        const marker = BULLET.exec(lines[i]!)![0].length;
        const body = [lines[i++]!.slice(marker)];
        // Following lines belong to the item while they are indented (or blank lines between indented ones).
        while (i < lines.length && (lines[i]!.startsWith(" ".repeat(marker)) || (lines[i]!.trim() === "" && (lines[i + 1] ?? "").startsWith(" ".repeat(marker))))) {
          body.push(lines[i++]!.slice(marker));
        }
        items.push(`<li>${renderMarkdown(body.join("\n"))}</li>`);
      }
      out.push(`<${ordered ? "ol" : "ul"}>${items.join("")}</${ordered ? "ol" : "ul"}>`);
    } else {
      const para: string[] = [];
      while (i < lines.length && lines[i]!.trim() !== "" && lines[i]!.trim() !== "$$" && !(para.length > 0 && BULLET.test(lines[i]!))) para.push(lines[i++]!);
      out.push(`<p>${renderInline(para.join(" "))}</p>`);
    }
  }
  return out.join("\n");
}
