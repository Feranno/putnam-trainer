import { envelopeSchema } from "../schema.ts";
import type { EventStore } from "./store.ts";

const DB = "putnam-trainer";
const STORE = "events";

function open(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = factory.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const done = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });

interface Row {
  id: string;
  seq: number;
  line: string;
}

/** Browser-only storage. Rows keep insertion order so export returns lines in the order they were appended. */
export class IdbStore implements EventStore {
  readonly kind = "browser" as const;
  private readonly factory: IDBFactory;
  constructor(factory: IDBFactory = indexedDB) {
    this.factory = factory;
  }

  async load(): Promise<string> {
    const db = await open(this.factory);
    const rows = await new Promise<Row[]>((resolve, reject) => {
      const req = db.transaction(STORE).objectStore(STORE).getAll();
      req.onsuccess = () => resolve(req.result as Row[]);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return rows.sort((a, b) => a.seq - b.seq).map((r) => `${r.line}\n`).join("");
  }

  async append(jsonl: string): Promise<void> {
    const db = await open(this.factory);
    const tx = db.transaction(STORE, "readwrite");
    const os = tx.objectStore(STORE);
    const count = await new Promise<number>((resolve, reject) => {
      const r = os.count();
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    let seq = count;
    for (const line of jsonl.split("\n")) {
      if (!line.trim()) continue;
      const ev = envelopeSchema.safeParse(JSON.parse(line));
      if (!ev.success) throw new Error(`refusing to store a line that is not an event: ${ev.error.issues[0]?.message}`);
      // add() fails on a duplicate id. Stopping the error before it reaches the transaction keeps retries idempotent.
      const req = os.add({ id: ev.data.id, seq: seq++, line } satisfies Row);
      req.onerror = (e) => {
        e.preventDefault();
        e.stopPropagation();
      };
    }
    await done(tx);
    db.close();
  }
}

/** Merges a pasted or uploaded JSONL export into the store; returns how many lines were skipped as bad. */
export async function importJsonl(store: EventStore, text: string): Promise<{ added: number; skipped: number }> {
  const before = (await store.load()).split("\n").filter(Boolean).length;
  const good: string[] = [];
  let skipped = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      if (envelopeSchema.safeParse(JSON.parse(line)).success) good.push(line);
      else skipped++;
    } catch {
      skipped++;
    }
  }
  if (good.length > 0) await store.append(`${good.join("\n")}\n`);
  const after = (await store.load()).split("\n").filter(Boolean).length;
  return { added: after - before, skipped };
}
