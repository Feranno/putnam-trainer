import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Task words: "Never commit, publish or sync the text" - the dev server must not serve the private cache as a static file.
const root = resolve(import.meta.dirname, "..");
const privateDir = join(root, "content/private/vite-deny-probe");
let server: ViteDevServer;
let base: string;

beforeAll(async () => {
  mkdirSync(privateDir, { recursive: true });
  writeFileSync(join(privateDir, "probe.json"), '{"secret":"statement text"}');
  server = await createServer({ root, configFile: join(root, "vite.config.ts"), server: { port: 0, host: "127.0.0.1" }, logLevel: "silent" });
  await server.listen();
  base = `http://127.0.0.1:${(server.httpServer!.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await server?.close();
  rmSync(privateDir, { recursive: true, force: true });
});

describe("the dev server and the private folder", () => {
  it.each(["/content/private/vite-deny-probe/probe.json", `/@fs${privateDir}/probe.json`])("answers 403 for %s and never sends its text", async (path) => {
    const res = await fetch(base + path);
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain("statement text");
  });
});
