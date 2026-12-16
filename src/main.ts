import { bundledContent } from "./bundledContent.ts";
import { formatDebug } from "./debug.ts";
import { loadFromText } from "./engine.ts";
import { plan } from "./plan.ts";
import { FileStore } from "./storage/fileStore.ts";
import { IdbStore, importJsonl } from "./storage/idbStore.ts";
import type { EventStore } from "./storage/store.ts";

async function chooseStore(): Promise<{ store: EventStore; note: string }> {
  const file = new FileStore();
  try {
    await file.load();
    return { store: file, note: "file store (local server)" };
  } catch (e) {
    return { store: new IdbStore(), note: `browser store (file server unavailable: ${(e as Error).message})` };
  }
}

async function render(): Promise<void> {
  const app = document.getElementById("app");
  if (!app) return;
  const { store, note } = await chooseStore();
  const today = new URLSearchParams(location.search).get("today") ?? new Date().toLocaleDateString("en-CA");
  const loaded = loadFromText(await store.load(), bundledContent());
  const text = formatDebug(loaded, plan(loaded.state, today), note);

  app.replaceChildren();
  const pre = document.createElement("pre");
  pre.id = "debug";
  pre.textContent = text;
  const exp = document.createElement("button");
  exp.textContent = "Export JSONL";
  exp.onclick = async () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([await store.load()], { type: "application/x-ndjson" }));
    a.download = "attempts.jsonl";
    a.click();
  };
  const imp = document.createElement("input");
  imp.type = "file";
  imp.accept = ".jsonl";
  imp.onchange = async () => {
    const f = imp.files?.[0];
    if (f) {
      await importJsonl(store, await f.text());
      await render();
    }
  };
  app.append(exp, imp, pre);
}

void render();
