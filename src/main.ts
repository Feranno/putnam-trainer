import { bundledContent } from "./bundledContent.ts";
import { formatDebug } from "./debug.ts";
import { loadFromText } from "./engine.ts";
import { plan } from "./plan.ts";
import { FileStore } from "./storage/fileStore.ts";
import { IdbStore, importJsonl } from "./storage/idbStore.ts";
import type { EventStore } from "./storage/store.ts";

/**
 * File mode is the default and stays bound to the selected file even when the server is down:
 * a silent switch would give imports and exports a second history. Browser mode is chosen on purpose
 * with ?store=browser (or VITE_PROGRESS_STORE=browser).
 */
function chooseStore(): { store: EventStore; note: string } {
  const mode = new URLSearchParams(location.search).get("store") ?? import.meta.env.VITE_PROGRESS_STORE ?? "file";
  return mode === "browser" ? { store: new IdbStore(), note: "browser store (IndexedDB)" } : { store: new FileStore(), note: "file store (local server)" };
}

async function render(): Promise<void> {
  const app = document.getElementById("app");
  if (!app) return;
  const { store, note } = chooseStore();
  const today = new URLSearchParams(location.search).get("today") ?? new Date().toLocaleDateString("en-CA");
  let text: string;
  try {
    const loaded = loadFromText(await store.load(), bundledContent());
    text = formatDebug(loaded, plan(loaded.state, today), note);
  } catch (e) {
    text = `${note}\n\nCannot read progress: ${(e as Error).message}\nNothing is shown, imported or exported until the ${store.kind} store answers.`;
  }

  app.replaceChildren();
  const pre = document.createElement("pre");
  pre.id = "debug";
  pre.textContent = text;
  const status = document.createElement("div");
  const guard = async (work: () => Promise<void>): Promise<void> => {
    try {
      await work();
      status.textContent = "";
    } catch (e) {
      status.textContent = `Failed: ${(e as Error).message}`;
    }
  };
  const exp = document.createElement("button");
  exp.textContent = "Export JSONL";
  exp.onclick = () =>
    guard(async () => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([await store.load()], { type: "application/x-ndjson" }));
      a.download = "attempts.jsonl";
      a.click();
    });
  const imp = document.createElement("input");
  imp.type = "file";
  imp.accept = ".jsonl";
  imp.onchange = () =>
    guard(async () => {
      const f = imp.files?.[0];
      if (f) {
        await importJsonl(store, await f.text());
        await render();
      }
    });
  app.append(exp, imp, status, pre);
}

void render();
