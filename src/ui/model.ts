import { signal } from "@preact/signals";
import { bundledContent } from "../bundledContent.ts";
import type { Content } from "../content.ts";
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

const readOutbox = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};
const writeOutbox = (lines: string[]): void => {
  if (lines.length === 0) localStorage.removeItem(OUTBOX_KEY);
  else localStorage.setItem(OUTBOX_KEY, JSON.stringify(lines));
  unsaved.value = lines.length;
};

function build(text: string): Model {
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

/** Sends everything waiting in the outbox. The server skips ids it already holds, so a retry cannot double a line. */
export async function flushOutbox(): Promise<void> {
  const lines = readOutbox();
  if (lines.length === 0) return;
  try {
    await store.append(lines.map((l) => `${l}\n`).join(""));
    writeOutbox([]);
  } catch {
    writeOutbox(lines);
  }
}

export async function load(): Promise<void> {
  try {
    const stored = await store.load();
    const have = new Set(stored.split("\n").map(idOf));
    const waiting = readOutbox().filter((l) => !have.has(idOf(l)));
    writeOutbox(waiting);
    model.value = build(stored + waiting.map((l) => `${l}\n`).join(""));
    loadError.value = undefined;
    if (waiting.length > 0) await flushOutbox();
  } catch (e) {
    loadError.value = (e as Error).message;
  }
}

let counter = 0;
export function newId(prefix = "e"): string {
  const rand = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(16).slice(2, 10);
  return `${prefix}-${rand}-${(counter++).toString(36)}`;
}

export function makeEvent(type: string, rest: Record<string, unknown> = {}, id = newId()): RawEvent {
  return { v: 1, id, at: localIso(clock.now()), type, ...rest };
}

/** Appends events: replays them at once, then stores them; if the store refuses they wait in the outbox. */
export async function act(events: RawEvent[]): Promise<void> {
  if (events.length === 0) return;
  const lines = events.map((e) => JSON.stringify(e));
  const m = model.value;
  model.value = build((m?.text ?? "") + lines.map((l) => `${l}\n`).join(""));
  const waiting = readOutbox();
  try {
    await store.append([...waiting, ...lines].map((l) => `${l}\n`).join(""));
    writeOutbox([]);
  } catch {
    writeOutbox([...waiting, ...lines]);
  }
}

/** Test helper: forget everything so a screen test starts from nothing. */
export function resetModel(): void {
  model.value = undefined;
  unsaved.value = 0;
  loadError.value = undefined;
  content = undefined;
  store = new FileStore();
}
