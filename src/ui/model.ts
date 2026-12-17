import { signal } from "@preact/signals";
import { bundledContent } from "../bundledContent.ts";
import type { Content } from "../content.ts";
import { decodeLine } from "../log.ts";
import { loadFromText, type Loaded } from "../engine.ts";
import { plan, type TodayPlan } from "../plan.ts";
import { FileStore } from "../storage/fileStore.ts";
import { IdbStore } from "../storage/idbStore.ts";
import type { EventStore } from "../storage/store.ts";
import { clock, localDay, localIso } from "./clock.ts";
import { readExtras, type Extras } from "./extras.ts";
import { latexReplay, type DrillState } from "./latex.ts";
import { stagesOf, type Stage } from "./stages.ts";

export const OUTBOX_KEY = "putnam.outbox";

export type RawEvent = { id: string; at: string; v: 1; type: string; [k: string]: unknown };

export interface Model {
  text: string;
  loaded: Loaded;
  today: string;
  plan: TodayPlan;
  extras: Extras;
  drills: Record<string, DrillState>;
  stages: Stage[];
}

export const model = signal<Model | undefined>(undefined);
/** Events written here and not yet stored by the server. */
export const unsaved = signal(0);
export const loadError = signal<string | undefined>(undefined);

let store: EventStore = new FileStore();
let content: Content | undefined;

export const getStore = (): EventStore => store;

export function configure(opts: { store?: EventStore; content?: Content }): void {
  if (opts.store) store = opts.store;
  if (opts.content) content = opts.content;
}

/** File mode is the default and never falls back to another store; ?store=browser chooses IndexedDB on purpose. */
export function chooseStore(search: string): EventStore {
  const mode = new URLSearchParams(search).get("store") ?? import.meta.env?.VITE_PROGRESS_STORE ?? "file";
  return mode === "browser" ? new IdbStore() : new FileStore();
}

/** One outbox per destination, so a proof saved for the file server can never be sent into the browser store's history. */
export const outboxKey = (): string => `${OUTBOX_KEY}.${store.kind}`;
const readOutbox = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(outboxKey()) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};
const writeOutbox = (lines: string[]): void => {
  if (lines.length === 0) localStorage.removeItem(outboxKey());
  else localStorage.setItem(outboxKey(), JSON.stringify(lines));
  unsaved.value = lines.length;
};

function build(raw: string): Model {
  const text = raw === "" || raw.endsWith("\n") ? raw : `${raw}\n`;
  const loaded = loadFromText(text, (content ??= bundledContent()));
  const today = localDay(clock.now());
  const extras = readExtras(text);
  return { text, loaded, today, plan: plan(loaded.state, today), extras, drills: latexReplay(extras.drills), stages: stagesOf(loaded.state) };
}

const idOf = (line: string): string | undefined => {
  try {
    return (JSON.parse(line) as { id?: string }).id;
  } catch {
    return undefined;
  }
};

/** The ids the server counts as stored: only lines the app can read, as in server/server.ts. */
const storedIds = (text: string): Set<string> => {
  const found = new Set<string>();
  for (const l of text.split("\n")) {
    const d = l.trim() === "" ? undefined : decodeLine(l);
    if (d && d.kind !== "bad") found.add(d.id);
  }
  return found;
};

/** Reads, loads and sends run one at a time, so a stale read can never replace the screen after a send has cleared its queue. */
let sending: Promise<void> = Promise.resolve();
const exclusive = (fn: () => Promise<void>): Promise<void> => (sending = sending.then(fn, fn));

/** Set when one event alone is larger than the server accepts: it can never be stored, so it is moved out of the queue. */
export const sendIssue = signal<string | undefined>(undefined);
/** The file server rejects bodies over 1 MB (server/server.ts); batches to it stay below that. The browser store has no such limit. */
const batchLimit = (): number => (store.kind === "file" ? 900_000 : Number.POSITIVE_INFINITY);

/** Ids of events written here and not yet acknowledged by the server. */
export const pendingIds = (): Set<string> => new Set(readOutbox().map((l) => idOf(l) ?? ""));

async function flushNow(): Promise<void> {
  sendIssue.value = undefined;
  for (;;) {
    const queued = readOutbox();
    const batch: string[] = [];
    let bytes = 0;
    for (const l of queued) {
      const size = new TextEncoder().encode(l).length + 1;
      if (size > batchLimit()) {
        // Only a proof version can be this large, and its text lives on in the editor's draft on this device. The version leaves the
        // queue and the replayed screen, so it is never shown as saved or as part of the stored history.
        const id = idOf(l);
        writeOutbox(readOutbox().filter((x) => idOf(x) !== id));
        const m = model.value;
        if (m) model.value = build(m.text.split("\n").filter((x) => x === "" || idOf(x) !== id).join("\n"));
        sendIssue.value = "A proof was too large for the server to store, so it is not saved. Its text is still on this device, in the proof editor: shorten it and save again.";
        continue;
      }
      if (bytes + size > batchLimit()) break;
      batch.push(l);
      bytes += size;
    }
    if (batch.length === 0) break;
    try {
      await store.append(batch.map((l) => `${l}\n`).join(""));
    } catch {
      break;
    }
    const sent = new Set(batch.map(idOf));
    writeOutbox(readOutbox().filter((l) => !sent.has(idOf(l))));
  }
  unsaved.value = readOutbox().length;
}

/** Sends what waits in the outbox, then removes exactly the lines the server acknowledged. The server skips ids it holds, so a resend cannot double a line. */
export const flushOutbox = (): Promise<void> => exclusive(flushNow);

async function loadNow(): Promise<void> {
  try {
    const stored = await store.load();
    const have = storedIds(stored);
    // A line stays queued until a send is acknowledged: readable bytes can come back after a failed write, and a resend is skipped by id.
    const waiting = readOutbox().filter((l) => !have.has(idOf(l) ?? ""));
    // A crash can leave the stored text without its last newline; start pending lines on a fresh line.
    const lead = stored !== "" && !stored.endsWith("\n") ? "\n" : "";
    model.value = build(stored + lead + waiting.map((l) => `${l}\n`).join(""));
    loadError.value = undefined;
    unsaved.value = readOutbox().length;
    if (readOutbox().length > 0) await flushNow();
  } catch (e) {
    loadError.value = (e as Error).message;
  }
}

export const load = (): Promise<void> => exclusive(loadNow);

/** Called on a timer and when the window returns: retries a failed load or unsent events, and replans when the local day has changed. */
export async function retry(): Promise<void> {
  if (loadError.value) return load();
  if (readOutbox().length > 0) await flushOutbox();
  const m = model.value;
  if (m && m.today !== localDay(clock.now())) model.value = build(m.text);
}

let counter = 0;
export function newId(prefix = "e"): string {
  const rand = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(16).slice(2, 10);
  return `${prefix}-${rand}-${(counter++).toString(36)}`;
}

export function makeEvent(type: string, rest: Record<string, unknown> = {}, id = newId()): RawEvent {
  return { v: 1, id, at: localIso(clock.now()), type, ...rest };
}

/** Appends events: stores them in the outbox first so closing the window cannot lose them, replays them at once, then sends. */
export async function act(events: RawEvent[]): Promise<boolean> {
  if (events.length === 0) return true;
  const lines = events.map((e) => JSON.stringify(e));
  // Only a proof version has a recoverable draft. Any other event too large for the server is refused before anything is written,
  // so its form stays open with the text for the learner to shorten; returns false then.
  const tooLarge = events.some((e, i) => e.type !== "proof.saved" && new TextEncoder().encode(lines[i]!).length + 1 > batchLimit());
  if (tooLarge) {
    sendIssue.value = "That entry is too large for the server to store, so it was not saved. Shorten the text and save again.";
    return false;
  }
  writeOutbox([...readOutbox(), ...lines]);
  const m = model.value;
  model.value = build((m?.text ?? "") + lines.map((l) => `${l}\n`).join(""));
  await flushOutbox();
  return true;
}

/** Test helper: forget everything so a screen test starts from nothing. */
export function resetModel(): void {
  model.value = undefined;
  unsaved.value = 0;
  loadError.value = undefined;
  content = undefined;
  store = new FileStore();
  sending = Promise.resolve();
  sendIssue.value = undefined;
}
