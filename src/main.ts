import { bundledContent } from "./bundledContent.ts";
import { formatDebug } from "./debug.ts";
import { loadFromText } from "./engine.ts";
import { plan, type TodayPlan } from "./plan.ts";
import { loadStatementCache, statementViews } from "./statements/panel.ts";
import "katex/dist/katex.min.css";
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
  let todays: TodayPlan | undefined;
  try {
    const loaded = loadFromText(await store.load(), bundledContent());
    todays = plan(loaded.state, today);
    text = formatDebug(loaded, todays, note);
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
  const layout = document.createElement("div");
  layout.id = "layout";
  layout.append(pre, await statementPanel(todays, store.kind === "file"));
  app.append(exp, imp, status, layout);
}

void render();

/**
 * The private Putnam statements for today's problems, beside the plan. The kernel has no timer screen yet;
 * this panel is what the attempt screen will show next to its timer.
 */
async function statementPanel(todays: TodayPlan | undefined, hasServer: boolean): Promise<HTMLElement> {
  const panel = document.createElement("aside");
  panel.id = "statements";
  if (!todays || !hasServer) return panel;
  try {
    // ?problem=putnam-2019-a1,putnam-2026-d3 shows those statements too, whether or not today's plan holds them.
    const extra = (new URLSearchParams(location.search).get("problem") ?? "").split(",").filter(Boolean);
    const views = statementViews(todays, await loadStatementCache(), extra);
    if (views.length === 0) panel.textContent = "No private statement for today's problems. Run npm run statements:import to build the cache.";
    for (const v of views) {
      const sec = document.createElement("section");
      const h = document.createElement("h2");
      h.textContent = v.label;
      const body = document.createElement("div");
      // renderMarkdown escapes all text and KaTeX runs with trust off, so this HTML carries nothing from the TeX but math.
      body.innerHTML = v.html;
      const links = document.createElement("p");
      for (const [label, href] of [["problem PDF", v.pdfUrl], ["solutions (the authors ask for links, not copies)", v.solutionUrl]] as const) {
        if (!href) continue;
        const a = document.createElement("a");
        a.href = href;
        a.textContent = label;
        a.target = "_blank";
        a.rel = "noopener";
        links.append(a, " ");
      }
      sec.append(h, body, links);
      panel.append(sec);
    }
  } catch (e) {
    panel.textContent = `Statements unavailable: ${(e as Error).message}`;
  }
  return panel;
}
