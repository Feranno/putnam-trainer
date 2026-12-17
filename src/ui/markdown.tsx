import type { ComponentChildren } from "preact";
import { Tex } from "./common.tsx";
import { mathRuns } from "./mathRuns.ts";

const MARK = "\u0000";

/** Inline Markdown (code, bold, italic) over text whose math has been replaced by numbered placeholders. */
function inline(text: string, math: Map<number, ComponentChildren>, key: string): ComponentChildren[] {
  const out: ComponentChildren[] = [];
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*\n]+)\*|\u0000(\d+)\u0000/g;
  let last = 0;
  let n = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${n++}`;
    if (m[1] !== undefined) out.push(<code key={k}>{m[1]}</code>);
    else if (m[2] !== undefined) out.push(<strong key={k}>{inline(m[2], math, k)}</strong>);
    else if (m[3] !== undefined) out.push(<em key={k}>{inline(m[3], math, k)}</em>);
    else out.push(<span key={k}>{math.get(Number(m[4]))}</span>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/**
 * Markdown for a typed proof: headings, bullet lists, paragraphs and inline emphasis. Math is lifted out first so the
 * dollar-delimited runs are the same ones the diagnostics read, and nothing is written as HTML.
 */
export function Markdown({ text }: { text: string }) {
  const math = new Map<number, ComponentChildren>();
  let i = 0;
  const flat = mathRuns(text)
    .map((r) => {
      if (!r.math) return r.text;
      const id = i++;
      math.set(id, <Tex tex={r.text} display={r.display} />);
      return `${MARK}${id}${MARK}`;
    })
    .join("");
  const blocks = flat.split(/\n{2,}/).filter((b) => b.trim() !== "");
  return (
    <div class="markdown">
      {blocks.map((b, bi) => {
        const lines = b.split("\n");
        const key = `b${bi}`;
        if (lines.every((l) => /^\s*[-*]\s+/.test(l))) return <ul key={key}>{lines.map((l, li) => <li key={li}>{inline(l.replace(/^\s*[-*]\s+/, ""), math, `${key}-${li}`)}</li>)}</ul>;
        const h = /^(#{1,3})\s+(.*)$/.exec(b.trim());
        if (h && lines.length === 1) return <h4 key={key}>{inline(h[2] as string, math, key)}</h4>;
        return <p key={key}>{lines.flatMap((l, li) => [li > 0 ? <br key={`br${li}`} /> : null, ...inline(l, math, `${key}-${li}`)])}</p>;
      })}
    </div>
  );
}
