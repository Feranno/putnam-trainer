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

/**
 * Parses attempts.jsonl. A bad line is skipped and reported, never fatal: a crash can leave a truncated last line.
 */
export function parseJsonl(text: string): ParsedLog {
  const events: AttemptEvent[] = [];
  const issues: LogIssue[] = [];
  let ignored = 0;
  const lines = text.split("\n");
  lines.forEach((raw, i) => {
    if (raw.trim() === "") return;
    const line = i + 1;
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch (e) {
      issues.push({ code: "malformed-json", line, message: (e as Error).message, raw });
      return;
    }
    const env = envelopeSchema.safeParse(json);
    if (!env.success) {
      issues.push({ code: "malformed-event", line, message: env.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; "), raw });
      return;
    }
    if (!KNOWN_EVENT_TYPES.has(env.data.type) || env.data.v !== 1) {
      ignored++;
      return;
    }
    const ev = eventSchema.safeParse(json);
    if (ev.success) events.push(ev.data);
    else {
      issues.push({ code: "malformed-event", line, message: ev.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; "), raw });
    }
  });
  return { events, issues, ignored };
}

export const serializeEvent = (e: AttemptEvent): string => JSON.stringify(e);
export const serializeLog = (events: readonly AttemptEvent[]): string => events.map(serializeEvent).map((l) => `${l}\n`).join("");
