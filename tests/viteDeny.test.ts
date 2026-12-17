import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { IncomingMessage, ServerResponse, createServer as createHttp, type Server } from "node:http";
import { Socket, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { refuseStatementsFromElsewhere } from "../server/server.ts";

// Task words: "Never commit, publish or sync the text" - the dev server must not serve the private cache as a static file,
// and must not pass a statement request from another machine on to the local server.
// The probe runs in a disposable project root, so nothing here can touch the project's real cache.
const configFile = resolve(import.meta.dirname, "../vite.config.ts");
const forwarded: string[] = [];
let root: string;
let vite: ViteDevServer;
let backend: Server;
let base: string;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "vite-private-probe-"));
  mkdirSync(join(root, "content/private/statements"), { recursive: true });
  writeFileSync(join(root, "content/private/statements/probe.json"), '{"secret":"statement text"}');
  backend = createHttp((req, res) => {
    forwarded.push(req.url ?? "");
    res.end("from the local server");
  });
  await new Promise<void>((r) => backend.listen(0, "127.0.0.1", r));
  // The config reads PORT when it loads, so this must be set before the dev server starts.
  process.env.PORT = String((backend.address() as AddressInfo).port);
  vite = await createServer({ root, configFile, server: { port: 0, host: "127.0.0.1" }, logLevel: "silent" });
  await vite.listen();
  base = `http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}`;
});

afterAll(async () => {
  delete process.env.PORT;
  await vite?.close();
  await new Promise((r) => backend?.close(r));
  rmSync(root, { recursive: true, force: true });
});

describe("the dev server and the private folder", () => {
  it.each(["/content/private/statements/probe.json", "/@fs/PRIVATE/content/private/statements/probe.json"])("answers 403 for %s and never sends its text", async (path) => {
    const res = await fetch(base + path.replace("PRIVATE", root));
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain("statement text");
  });

  it("passes a statement request from this machine on to the local server", async () => {
    forwarded.length = 0;
    const res = await fetch(`${base}/api/statements`);
    expect(await res.text()).toBe("from the local server");
    expect(forwarded).toEqual(["/api/statements"]);
  });
});

describe("the proxy's refusal of statement requests from other machines", () => {
  const from = (url: string, remoteAddress: string | undefined) => refuseStatementsFromElsewhere({ url, socket: { remoteAddress } });

  it("refuses a statement request from another address before it is forwarded, and lets everything else through", () => {
    expect(from("/api/statements", "192.168.1.20")).toBe(false);
    expect(from("/api/statements?x=1", undefined)).toBe(false);
    expect(from("/api/statements", "127.0.0.1")).toBeUndefined();
    expect(from("/api/events", "192.168.1.20")).toBeUndefined();
  });
});

describe("the running proxy and a request that does not come from this machine", () => {
  // The dev server stays on the loopback listener; the request is handed to its middleware with a foreign peer address,
  // so no listener is ever reachable from another device.
  const ask = (url: string, remoteAddress: string): Promise<number> =>
    new Promise((resolveStatus, reject) => {
      const socket = Object.defineProperty(new Socket(), "remoteAddress", { value: remoteAddress });
      const req = Object.assign(new IncomingMessage(socket), { url, method: "GET", headers: { host: "127.0.0.1" } });
      const res = new ServerResponse(req);
      res.write = () => true;
      res.end = (() => (resolveStatus(res.statusCode), res)) as typeof res.end;
      vite.middlewares(req, res, (err?: unknown) => reject(err ?? new Error("not handled")));
    });

  it("answers 404 and never forwards a statement request from another address", async () => {
    forwarded.length = 0;
    expect(await ask("/api/statements", "192.168.1.20")).toBe(404);
    expect(forwarded).toEqual([]);
  });
});
