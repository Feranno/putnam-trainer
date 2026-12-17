import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { IncomingMessage, ServerResponse, request, type Server } from "node:http";
import { Socket, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp, fromThisMachine } from "../server/server.ts";
import { fixtureText } from "./helpers.ts";

// Spec: "a ~100-line Node server appending to attempts.jsonl with a dated daily backup, last 30 kept".
const dirs: string[] = [];
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const scratch = (): string => {
  const d = mkdtempSync(join(tmpdir(), "putnam-server-"));
  dirs.push(d);
  return d;
};

async function start(dir: string, today = new Date(2026, 11, 16, 10, 0, 0), statementsFile?: string): Promise<number> {
  const s = createApp({ dir, now: () => today, ...(statementsFile ? { statementsFile } : {}) });
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return (s.address() as AddressInfo).port;
}

function call(port: number, method: string, body?: string, headers: Record<string, string> = {}, path = "/api/events"): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers: { Host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let text = "";
      res.on("data", (c: Buffer) => (text += c.toString()));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, text }));
    });
    req.on("error", reject);
    req.end(body);
  });
}
const post = (port: number, body: string, headers: Record<string, string> = { "Content-Type": "application/x-ndjson" }) => call(port, "POST", body, headers);

const lines = fixtureText("week2").split("\n").filter(Boolean);

describe("file store server", () => {
  it("appends events, serves them back, and keeps them across a restart", async () => {
    const dir = scratch();
    const port = await start(dir);
    expect((await call(port, "GET")).text).toBe("");
    const first = `${lines.slice(0, 5).join("\n")}\n`;
    expect(JSON.parse((await post(port, first)).text)).toEqual({ appended: 5, skipped: 0 });
    expect(readFileSync(join(dir, "attempts.jsonl"), "utf8")).toBe(first);
    await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
    const again = await start(dir);
    expect((await call(again, "GET")).text).toBe(first);
    expect(JSON.parse((await post(again, `${lines.slice(3, 8).join("\n")}\n`)).text)).toEqual({ appended: 3, skipped: 2 });
    expect((await call(again, "GET")).text).toBe(`${lines.slice(0, 8).join("\n")}\n`);
  });

  it("rejects the whole body when a line is invalid, leaving the file untouched", async () => {
    const dir = scratch();
    const port = await start(dir);
    await post(port, `${lines[0]}\n`);
    const bad = await post(port, `${lines[1]}\n{"truncated":\n`);
    expect(bad.status).toBe(400);
    expect(JSON.parse(bad.text).issues[0].line).toBe(2);
    expect(readFileSync(join(dir, "attempts.jsonl"), "utf8")).toBe(`${lines[0]}\n`);
    expect(JSON.parse((await post(port, `${lines[1]}\n`)).text).appended).toBe(1);
  });

  it("starts on a fresh line when a crash left the last line unfinished", async () => {
    const dir = scratch();
    writeFileSync(join(dir, "attempts.jsonl"), `${lines[0]}\n${(lines[1] ?? "").slice(0, 30)}`);
    const port = await start(dir);
    await post(port, `${lines[2]}\n`);
    const text = readFileSync(join(dir, "attempts.jsonl"), "utf8");
    expect(text.split("\n")).toEqual([lines[0], (lines[1] ?? "").slice(0, 30), lines[2], ""]);
  });

  it("takes one dated backup a day before the first write and keeps the newest 30", async () => {
    const dir = scratch();
    mkdirSync(join(dir, "backups"));
    writeFileSync(join(dir, "attempts.jsonl"), `${lines[0]}\n`);
    for (let d = 0; d < 35; d++) {
      const day = new Date(Date.UTC(2026, 9, 20 + d)).toISOString().slice(0, 10);
      writeFileSync(join(dir, "backups", `attempts-${day}.jsonl`), "old\n");
    }
    const port = await start(dir);
    await post(port, `${lines[1]}\n`);
    await post(port, `${lines[2]}\n`);
    const names = readdirSync(join(dir, "backups")).sort();
    expect(names).toHaveLength(30);
    expect(names.at(-1)).toBe("attempts-2026-12-16.jsonl");
    expect(readFileSync(join(dir, "backups", "attempts-2026-12-16.jsonl"), "utf8")).toBe(`${lines[0]}\n`);
  });

  it("refuses a cross-site style post (text/plain), a foreign Host, and other paths and methods", async () => {
    const dir = scratch();
    const port = await start(dir);
    expect((await post(port, `${lines[0]}\n`, { "Content-Type": "text/plain" })).status).toBe(415);
    expect((await post(port, `${lines[0]}\n`, { "Content-Type": "application/x-ndjson", Host: "evil.example" })).status).toBe(403);
    expect((await call(port, "DELETE")).status).toBe(405);
    expect(existsSync(join(dir, "attempts.jsonl"))).toBe(false);
  });
});

// Task words: "lets the trainer show it beside the timer" - the page reads the private cache through this route.
describe("private statement route", () => {
  const cache = '{"version":1,"years":{},"statements":{}}\n';

  it("serves the cache file to this machine and says how to build it when there is none", async () => {
    const dir = scratch();
    const file = join(dir, "statements.json");
    const missing = await start(dir, undefined, file);
    const none = await call(missing, "GET", undefined, {}, "/api/statements");
    expect(none.status).toBe(404);
    expect(none.text).toContain("npm run statements:import");
    writeFileSync(file, cache);
    expect(await call(missing, "GET", undefined, {}, "/api/statements")).toEqual({ status: 200, text: cache });
  });

  it("is read-only and refuses a foreign Host, so a web page cannot read or change the text", async () => {
    const dir = scratch();
    const file = join(dir, "statements.json");
    writeFileSync(file, cache);
    const port = await start(dir, undefined, file);
    expect((await call(port, "POST", "x", { "Content-Type": "application/x-ndjson" }, "/api/statements")).status).toBe(405);
    expect((await call(port, "GET", undefined, { Host: "evil.example" }, "/api/statements")).status).toBe(403);
    expect(readFileSync(file, "utf8")).toBe(cache);
  });

  it("answers 403 to a connection that does not come from this machine, even with a loopback Host header", () => {
    const dir = scratch();
    const file = join(dir, "statements.json");
    writeFileSync(file, cache);
    const app = createApp({ dir, statementsFile: file });
    const ask = (remoteAddress: string): ServerResponse => {
      const socket = Object.defineProperty(new Socket(), "remoteAddress", { value: remoteAddress });
      const req = Object.assign(new IncomingMessage(socket), { url: "/api/statements", method: "GET", headers: { host: "127.0.0.1:5173" } });
      const res = new ServerResponse(req);
      res.write = () => true;
      res.end = (() => res) as typeof res.end;
      app.emit("request", req, res);
      return res;
    };
    expect(ask("192.168.1.20").statusCode).toBe(403);
    expect(ask("127.0.0.1").statusCode).toBe(200);
  });

  it("treats only a connection from this machine as local, whatever Host it names", () => {
    expect(["127.0.0.1", "::1", "::ffff:127.0.0.1"].map(fromThisMachine)).toEqual([true, true, true]);
    expect([undefined, "192.168.1.20", "10.0.0.5", "::ffff:192.168.1.20"].map(fromThisMachine)).toEqual([false, false, false, false]);
  });
});
