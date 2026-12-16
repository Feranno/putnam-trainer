import type { Content } from "./content.ts";
import type { LogIssue } from "./log.ts";
import { parseJsonl } from "./log.ts";
import { replay } from "./replay.ts";
import type { State } from "./state.ts";

export interface Loaded {
  state: State;
  logIssues: LogIssue[];
  ignored: number;
  eventCount: number;
}

/** Parses a JSONL log and replays it; bad lines are reported beside the state, never fatal. */
export function loadFromText(text: string, content: Content): Loaded {
  const parsed = parseJsonl(text);
  return { state: replay(parsed.events, content), logIssues: parsed.issues, ignored: parsed.ignored, eventCount: parsed.events.length };
}
