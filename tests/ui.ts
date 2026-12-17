import { act } from "preact/test-utils";
import { render } from "preact";
import { createElement } from "preact";
import { App } from "../src/ui/app.tsx";
import { clock } from "../src/ui/clock.ts";
import { configure, load, model, resetModel, unsaved } from "../src/ui/model.ts";
import { prefs } from "../src/ui/prefs.ts";
import { route, parseHash, startRouter } from "../src/ui/router.ts";
import type { Content } from "../src/content.ts";
import type { EventStore } from "../src/storage/store.ts";
import { decodeLine } from "../src/log.ts";

/** An in-memory store with the file server's rule that an id already stored is skipped. */
export class MemoryStore implements EventStore {
  readonly kind = "file" as const;
  text: string;
  down = false;
  /** Reads still answer while writes fail, as after a failed fsync. */
  failAppend = false;
  /** Body size the server accepts. */
  maxBody = 1_000_000;
  posts = 0;
  /** When set, an append waits for it first: a request still in flight. */
  hold: Promise<void> | undefined;
  constructor(text = "") {
    this.text = text;
  }
  async load(): Promise<string> {
    if (this.down) throw new Error("server is down");
    return this.text;
  }
  async append(jsonl: string): Promise<void> {
    if (this.hold) await this.hold;
    if (this.down || this.failAppend) throw new Error("server is down");
    if (jsonl.length > this.maxBody) throw new Error("body too large");
    this.posts++;
    const have = new Set(this.text.split("\n").flatMap((l) => (l.trim() ? [JSON.parse(l).id as string] : [])));
    for (const l of jsonl.split("\n")) {
      if (!l.trim() || decodeLine(l).kind === "bad") continue;
      const id = JSON.parse(l).id as string;
      if (!have.has(id)) this.text += `${l}\n`;
    }
  }
  /** The stored events, parsed. */
  events(): { id: string; type: string; [k: string]: unknown }[] {
    return this.text.split("\n").filter(Boolean).map((l) => JSON.parse(l));
  }
}

export const flush = async (): Promise<void> => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
};

export interface Harness {
  root: HTMLElement;
  store: MemoryStore;
  go(hash: string): Promise<void>;
  click(text: string | RegExp, within?: ParentNode): Promise<void>;
  type(label: string | RegExp, value: string): Promise<void>;
  text(): string;
  has(text: string | RegExp): boolean;
  unmount(): void;
}

const matches = (el: Element, t: string | RegExp): boolean => {
  const s = (el.textContent ?? "").replace(/\s+/g, " ").trim();
  return typeof t === "string" ? s === t : t.test(s);
};

/** Mounts the whole app on a store, at a fixed local time, and drives it through the DOM like a person. */
export async function mount(opts: { text?: string; content?: Content; now?: string; hash?: string }): Promise<Harness> {
  resetModel();
  localStorage.clear();
  prefs.value = { theme: "paper", clock: "min", problemLayout: "side", scene: null, quizMinutes: 25 };
  const store = new MemoryStore(opts.text ?? "");
  configure({ store, ...(opts.content ? { content: opts.content } : {}) });
  let now = Date.parse(opts.now ?? "2026-12-21T19:00:00-08:00");
  clock.now = () => new Date(now);
  Object.defineProperty(globalThis, "__advance", { value: (min: number) => (now += min * 60_000), configurable: true });
  startRouter();
  location.hash = opts.hash ?? "#/today";
  route.value = parseHash(location.hash);
  const root = document.createElement("div");
  document.body.append(root);
  await act(async () => {
    render(createElement(App, {}), root);
  });
  await flush();
  const h: Harness = {
    root,
    store,
    async go(hash) {
      location.hash = hash;
      route.value = parseHash(hash);
      await flush();
    },
    async click(t, within = root) {
      const el = [...within.querySelectorAll("button, a, summary, [role=button], label.choice")].find((e) => matches(e, t));
      if (!el) throw new Error(`nothing to click: ${String(t)}\n${root.textContent?.slice(0, 600)}`);
      await act(async () => {
        (el as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      });
      await flush();
    },
    async type(label, value) {
      const el = [...root.querySelectorAll("label")].find((l) => (typeof label === "string" ? (l.textContent ?? "").trim().startsWith(label) : matches(l, label)))?.querySelector("input, textarea, select") ?? root.querySelector(`[aria-label="${String(label)}"]`);
      if (!el) throw new Error(`no field: ${String(label)}`);
      await act(async () => {
        (el as HTMLInputElement).value = value;
        el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
      });
      await flush();
    },
    text: () => (root.textContent ?? "").replace(/\s+/g, " "),
    has: (t) => (typeof t === "string" ? h.text().includes(t) : t.test(h.text())),
    unmount: () => {
      render(null, root);
      root.remove();
    },
  };
  return h;
}

export const advance = (min: number): void => (globalThis as unknown as { __advance: (m: number) => void }).__advance(min);
export { model, unsaved, load };
export { retry } from "../src/ui/model.ts";
