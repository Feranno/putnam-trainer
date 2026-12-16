import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { IdbStore, importJsonl } from "../src/storage/idbStore.ts";
import { fixtureText } from "./helpers.ts";

// Spec: "browser = IndexedDB with JSONL export and import".
// fake-indexeddb stands in for the browser's IndexedDB; a real browser run is recorded separately.
describe("browser store", () => {
  it("round-trips a log: appended lines export in order, byte for byte", async () => {
    const store = new IdbStore(new IDBFactory());
    const log = fixtureText("week2");
    await store.append(log);
    expect(await store.load()).toBe(log);
  });

  it("keeps append idempotent: a retried batch adds nothing", async () => {
    const store = new IdbStore(new IDBFactory());
    const log = fixtureText("week2");
    await store.append(log);
    await store.append(log);
    expect(await store.load()).toBe(log);
  });

  it("imports an export into a fresh store, skipping lines that are not events", async () => {
    const source = fixtureText("week2");
    const target = new IdbStore(new IDBFactory());
    const result = await importJsonl(target, `${source}garbage\n{"no":"envelope"}\n`);
    expect(result).toEqual({ added: 62, skipped: 2 });
    expect(await target.load()).toBe(source);
  });

  it("keeps lines of event types this version does not know, so a newer export survives import", async () => {
    const target = new IdbStore(new IDBFactory());
    const future = '{"v":1,"id":"f001","at":"2026-12-08T09:00:00-08:00","type":"coach.noted"}\n';
    await importJsonl(target, future);
    expect(await target.load()).toBe(future);
  });

  it("merges an import with existing events by id", async () => {
    const lines = fixtureText("week2").split("\n").filter(Boolean);
    const target = new IdbStore(new IDBFactory());
    await target.append(`${lines.slice(0, 40).join("\n")}\n`);
    const result = await importJsonl(target, `${lines.join("\n")}\n`);
    expect(result.added).toBe(22);
    expect((await target.load()).split("\n").filter(Boolean)).toHaveLength(62);
  });
});
