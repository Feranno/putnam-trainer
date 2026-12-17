import { useEffect, useState } from "preact/hooks";
import katex from "katex";
import type { ComponentChildren } from "preact";
import type { State } from "../state.ts";
import { clock } from "./clock.ts";
import { go } from "./router.ts";
import { HATS, HAT_NAME, hatOpensLevel } from "../rules.ts";

/** The rank worn at a level: the highest hat whose exam opens at or below it; nothing is worn before Genin. */
export const BAND: Record<number, string> = Object.fromEntries(
  [1, 2, 3, 4, 5, 6, 7, 8, 9].map((l) => [l, HATS.filter((h) => hatOpensLevel(h) <= l).map((h) => HAT_NAME[h]).pop() ?? ""]),
);
export const levelWord = (l: number): string => `L${l} ${BAND[l] ?? ""}`.trim();

export const TRACK_NAME: Record<string, string> = {
  algebra: "Algebra",
  "number-theory": "Number theory",
  combinatorics: "Combinatorics",
  geometry: "Geometry",
  analysis: "Analysis",
  "linear-algebra": "Linear algebra",
};

export const pct = (x: number): string => `${Math.round(x * 100)}%`;

export function techName(state: State, id: string): string {
  return state.content.techniques.find((t) => t.id === id)?.name ?? id;
}

/** Only ordinary web addresses become links; anything else in imported content (a javascript: or data: address, or a plain reference) shows as text. */
export const safeHref = (url: string | undefined): string | undefined => {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : undefined;
  } catch {
    return undefined;
  }
};

export function SafeLink({ url, children }: { url: string | undefined; children: ComponentChildren }) {
  const href = safeHref(url);
  return href ? <a href={href} target="_blank" rel="noreferrer noopener">{children}</a> : <span>{children}{url && url !== children ? <small class="muted"> ({url})</small> : null}</span>;
}

/** Renders TeX with KaTeX; a parse error shows the source and the message, never a blank. */
export function Tex({ tex, display = false }: { tex: string; display?: boolean }) {
  let html: string;
  let error: string | undefined;
  try {
    html = katex.renderToString(tex, { displayMode: display, throwOnError: true, strict: "ignore" });
  } catch (e) {
    error = (e as Error).message.replace(/^KaTeX parse error:\s*/, "");
    html = "";
  }
  return error ? (
    <span class="tex-error" role="note">
      <code>{tex}</code> <small>{error}</small>
    </span>
  ) : (
    <span class="tex" dangerouslySetInnerHTML={{ __html: html }} />
  );
}

/** Text with $...$ and $$...$$ math. Everything outside the math stays plain text. */
export function Md({ text }: { text: string }) {
  const parts: ComponentChildren[] = [];
  const re = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let n = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    parts.push(<Tex key={n++} tex={(m[1] ?? m[2]) as string} display={m[1] !== undefined} />);
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <span class="md">{parts}</span>;
}

/** Re-renders every second while mounted; the value is only for display and never enters State. */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(clock.now().getTime());
  useEffect(() => {
    const t = setInterval(() => setNow(clock.now().getTime()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function Button({ children, onClick, kind = "primary", disabled, title, type = "button" }: { children: ComponentChildren; onClick?: () => void; kind?: "primary" | "ghost"; disabled?: boolean; title?: string; type?: "button" | "submit" }) {
  return (
    <button type={type} class={`btn ${kind}`} onClick={onClick} disabled={disabled} title={title}>
      {children}
    </button>
  );
}

export function Link({ to, children, kind = "ghost" }: { to: string; children: ComponentChildren; kind?: "primary" | "ghost" | "plain" }) {
  return (
    <a href={`#/${to}`} class={kind === "plain" ? "" : `btn ${kind}`} onClick={(e) => { e.preventDefault(); go(to); }}>
      {children}
    </a>
  );
}

export const minutesText = (m: number): string => `${Math.floor(m)}:${String(Math.floor((m % 1) * 60)).padStart(2, "0")}`;
