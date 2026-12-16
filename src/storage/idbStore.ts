import { decodeLine } from "../log.ts";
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
    const lines = jsonl.split("\n").filter((l) => l.trim() !== "");
    const decoded = lines.map((line) => ({ line, d: decodeLine(line) }));
    const bad = decoded.find((x) => x.d.kind === "bad");
    if (bad && bad.d.kind === "bad") throw new Error(`refusing to store an invalid line: ${bad.d.message}`);
    const db = await open(this.factory);
    try {
      const tx = db.transaction(STORE, "readwrite");
      const os = tx.objectStore(STORE);
      const rows = await new Promise<Row[]>((resolve, reject) => {
        const r = os.getAll();
        r.onsuccess = () => resolve(r.result as Row[]);
        r.onerror = () => reject(r.error);
      });
      // Insertion order continues after the highest stored row, so rows never tie after duplicates or imports.
      const have = new Set(rows.map((r) => r.id));
      let seq = rows.reduce((m, r) => Math.max(m, r.seq), -1) + 1;
      for (const { line, d } of decoded) {
        if (d.kind === "bad" || have.has(d.id)) continue;
        have.add(d.id);
        os.add({ id: d.id, seq: seq++, line } satisfies Row);
      }
      await done(tx);
    } finally {
      db.close();
    }
  }
}

/** Merges a pasted or uploaded JSONL export into the store; returns how many lines were skipped as bad. */
export async function importJsonl(store: EventStore, text: string): Promise<{ added: number; skipped: number }> {
  const before = (await store.load()).split("\n").filter(Boolean).length;
  const good: string[] = [];
  let skipped = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    if (decodeLine(line).kind === "bad") skipped++;
    else good.push(line);
  }
  if (good.length > 0) await store.append(`${good.join("\n")}\n`);
  const after = (await store.load()).split("\n").filter(Boolean).length;
  return { added: after - before, skipped };
}
