import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttp, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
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

// A request that reaches the dev server from this machine's own network address is not a loopback connection.
const lanAddress = Object.values(networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && !i.internal)?.address;

describe.skipIf(lanAddress === undefined)("the running proxy and a request from a non-loopback address", () => {
  it("answers 404 and never forwards a statement request, while other API paths are still forwarded", async () => {
    const lan = await createServer({ root, configFile, server: { port: 0, host: "0.0.0.0" }, logLevel: "silent" });
    await lan.listen();
    try {
      const port = (lan.httpServer!.address() as AddressInfo).port;
      forwarded.length = 0;
      const refused = await fetch(`http://${lanAddress}:${port}/api/statements`);
      expect(refused.status).toBe(404);
      expect(await refused.text()).not.toContain("from the local server");
      expect(forwarded).toEqual([]);
      expect(await (await fetch(`http://${lanAddress}:${port}/api/events`)).text()).toBe("from the local server");
      expect(forwarded).toEqual(["/api/events"]);
    } finally {
      await lan.close();
    }
  });
});
