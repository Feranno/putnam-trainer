export interface EventStore {
  readonly kind: "file" | "browser";
  /** The whole log as JSONL text. */
  load(): Promise<string>;
  /** Appends complete JSONL lines (each ending in a newline); events whose id is already stored are skipped. */
  append(jsonl: string): Promise<void>;
}
