/**
 * The one definition of where math starts and ends in the statement Markdown.
 * The TeX converter, the HTML renderer and the KaTeX check all split text with this function,
 * so none of them can disagree about a `$` that sits inside an \mbox{...}.
 */
export type Piece = { kind: "text"; text: string } | { kind: "math"; tex: string; display: boolean };

export class MathError extends Error {
  override name = "MathError";
}

/**
 * Splits `$...$` and `$$...$$` spans from the text around them. A backslash keeps the next character out of the
 * way, so `\$` is a dollar sign. Inside an inline span a `$` at brace depth above zero belongs to a nested
 * \mbox{$n$ terms}, not to the end of the span. An unclosed span throws.
 */
export function splitMath(s: string): Piece[] {
  const out: Piece[] = [];
  let text = "";
  const flush = (): void => {
    if (text !== "") out.push({ kind: "text", text });
    text = "";
  };
  let i = 0;
  while (i < s.length) {
    const c = s[i]!;
    if (c === "\\") {
      text += s.slice(i, i + 2);
      i += 2;
    } else if (c === "$" && s[i + 1] === "$") {
      const end = findDisplayEnd(s, i + 2);
      if (end < 0) throw new MathError(`unclosed $$ at ${i}`);
      flush();
      out.push({ kind: "math", tex: s.slice(i + 2, end), display: true });
      i = end + 2;
    } else if (c === "$") {
      const end = findInlineEnd(s, i + 1);
      if (end < 0) throw new MathError(`unclosed $ at ${i}`);
      flush();
      out.push({ kind: "math", tex: s.slice(i + 1, end), display: false });
      i = end + 1;
    } else {
      text += c;
      i++;
    }
  }
  flush();
  return out;
}

function findDisplayEnd(s: string, from: number): number {
  for (let j = from; j < s.length; j++) {
    if (s[j] === "\\") j++;
    else if (s[j] === "$" && s[j + 1] === "$") return j;
  }
  return -1;
}

/** Index of the `$` closing an inline span that starts at `from`, or -1. */
export function findInlineEnd(s: string, from: number): number {
  let depth = 0;
  for (let j = from; j < s.length; j++) {
    const c = s[j];
    if (c === "\\") j++;
    else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === "$" && depth <= 0) return j;
  }
  return -1;
}
