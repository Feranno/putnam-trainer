import { eventSchema, envelopeSchema, KNOWN_EVENT_TYPES, type AttemptEvent } from "./schema.ts";

export interface LogIssue {
  code: "malformed-json" | "malformed-event";
  line: number;
  message: string;
  raw: string;
}

export interface ParsedLog {
  events: AttemptEvent[];
  issues: LogIssue[];
  /** Well-formed lines of an event type this version does not know; kept in the file, never reported. */
  ignored: number;
}

export type DecodedLine =
  | { kind: "event"; id: string; event: AttemptEvent }
  /** Well-formed, but of an event type or version this app does not know: keep it, never report it. */
  | { kind: "future"; id: string }
  | { kind: "bad"; code: LogIssue["code"]; message: string };

const describe = (e: { issues: { path: PropertyKey[]; message: string }[] }): string => e.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ");

/** The one reading of a log line, shared by replay, the file server and the browser store. */
export function decodeLine(raw: string): DecodedLine {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (e) {
    return { kind: "bad", code: "malformed-json", message: (e as Error).message };
  }
  const env = envelopeSchema.safeParse(json);
  if (!env.success) return { kind: "bad", code: "malformed-event", message: describe(env.error) };
  if (!KNOWN_EVENT_TYPES.has(env.data.type) || env.data.v !== 1) return { kind: "future", id: env.data.id };
  const ev = eventSchema.safeParse(json);
  if (!ev.success) return { kind: "bad", code: "malformed-event", message: describe(ev.error) };
  return { kind: "event", id: ev.data.id, event: ev.data };
}

/**
 * Parses attempts.jsonl. A bad line is skipped and reported, never fatal: a crash can leave a truncated last line.
 */
export function parseJsonl(text: string): ParsedLog {
  const events: AttemptEvent[] = [];
  const issues: LogIssue[] = [];
  let ignored = 0;
  text.split("\n").forEach((raw, i) => {
    if (raw.trim() === "") return;
    const d = decodeLine(raw);
    if (d.kind === "event") events.push(d.event);
    else if (d.kind === "future") ignored++;
    else issues.push({ code: d.code, line: i + 1, message: d.message, raw });
  });
  return { events, issues, ignored };
}

export const serializeEvent = (e: AttemptEvent): string => JSON.stringify(e);
export const serializeLog = (events: readonly AttemptEvent[]): string => events.map(serializeEvent).map((l) => `${l}\n`).join("");
