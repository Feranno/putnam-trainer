import { signal } from "@preact/signals";

export interface Route {
  name: string;
  /** The id after the screen name, for #/problem/:attemptId and the like. */
  id?: string;
  query: URLSearchParams;
}

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#\/?/, "");
  const [path = "", q = ""] = raw.split("?");
  const [name = "", id] = path.split("/");
  return { name: name || "today", ...(id ? { id: decodeURIComponent(id) } : {}), query: new URLSearchParams(q) };
}

export const route = signal<Route>(parseHash(typeof location === "undefined" ? "" : location.hash));

let started = false;
export function startRouter(): void {
  if (started) return;
  started = true;
  const sync = (): void => {
    route.value = parseHash(location.hash);
  };
  addEventListener("hashchange", sync);
  sync();
}

export const go = (to: string): void => {
  location.hash = to.startsWith("#") ? to : `#/${to}`;
};
