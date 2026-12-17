/** Splits text into plain runs and $...$ or $$...$$ math runs; each math run is checked on its own. */
export function mathRuns(text: string): { math: boolean; text: string; display: boolean; start: number }[] {
  const out: { math: boolean; text: string; display: boolean; start: number }[] = [];
  const re = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ math: false, text: text.slice(last, m.index), display: false, start: last });
    out.push({ math: true, text: (m[1] ?? m[2]) as string, display: m[1] !== undefined, start: m.index });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ math: false, text: text.slice(last), display: false, start: last });
  return out;
}

