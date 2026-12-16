import type { EventStore } from "./store.ts";

/** Talks to the local Node server that owns ~/Documents/Putnam Trainer/attempts.jsonl. */
export class FileStore implements EventStore {
  readonly kind = "file" as const;
  private readonly base: string;
  constructor(base = "") {
    this.base = base;
  }

  async load(): Promise<string> {
    const r = await fetch(`${this.base}/api/events`);
    if (!r.ok) throw new Error(`GET /api/events answered ${r.status}`);
    return r.text();
  }

  async append(jsonl: string): Promise<void> {
    // A non-simple content type makes browsers preflight cross-site posts, which the server never approves.
    const r = await fetch(`${this.base}/api/events`, { method: "POST", headers: { "Content-Type": "application/x-ndjson" }, body: jsonl });
    if (!r.ok) throw new Error(`POST /api/events answered ${r.status}: ${await r.text()}`);
  }
}
