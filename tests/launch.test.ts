import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { agentPlist, LABEL } from "../scripts/loginAgent.ts";
import { createApp } from "../server/server.ts";

// Intent (PUT-5 accepted settings, "a login-agent launch, installed only after the captain's consent"): the launch setup is
// ready to install and checked without installing it, and one process serves the built app beside the API so the login
// item alone gets the captain to a working trainer.

const dirs: string[] = [];
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const scratch = (): string => {
  const d = mkdtempSync(join(tmpdir(), "putnam-launch-"));
  dirs.push(d);
  return d;
};

const OPTS = { node: "/opt/node & co/bin/node", serverScript: "/work/Putnam Trainer/server/server.ts", workDir: "/work/Putnam Trainer", dataDir: "/data/Putnam Trainer", logDir: "/logs", port: 5179 };

describe("the login agent's property list", () => {
  it("starts the server at login with the chosen data folder and port, and escapes markup characters in paths", () => {
    const plist = agentPlist(OPTS);
    expect(plist).toContain(`<key>Label</key><string>${LABEL}</string>`);
    expect(plist).toContain("<key>RunAtLoad</key><true/>");
    expect(plist).toContain("<string>/opt/node &amp; co/bin/node</string>\n    <string>/work/Putnam Trainer/server/server.ts</string>");
    expect(plist).toContain("<key>PORT</key><string>5179</string>");
    expect(plist).toContain("<key>PUTNAM_DATA_DIR</key><string>/data/Putnam Trainer</string>");
  });

  it.skipIf(process.platform !== "darwin")("passes the system's plutil lint, which rejects a list with an unescaped ampersand", () => {
    const d = scratch();
    const good = join(d, "good.plist");
    const bad = join(d, "bad.plist");
    writeFileSync(good, agentPlist(OPTS));
    writeFileSync(bad, agentPlist(OPTS).replace("&amp;", "&"));
    expect(spawnSync("plutil", ["-lint", good]).status).toBe(0);
    expect(spawnSync("plutil", ["-lint", bad]).status).not.toBe(0);
  });
});

async function start(staticDir?: string): Promise<number> {
  const s = createApp({ dir: scratch(), ...(staticDir ? { staticDir } : {}) });
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return (s.address() as AddressInfo).port;
}
const get = (port: number, path: string): Promise<{ status: number; type: string; text: string }> =>
  new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method: "GET", headers: { Host: `127.0.0.1:${port}` } }, (res) => {
      let text = "";
      res.on("data", (c: Buffer) => (text += c.toString()));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, type: String(res.headers["content-type"] ?? ""), text }));
    });
    req.on("error", reject);
    req.end();
  });

describe("the server serving the built app", () => {
  const site = (): string => {
    const d = join(scratch(), "site");
    mkdirSync(join(d, "assets"), { recursive: true });
    writeFileSync(join(d, "index.html"), "<title>Putnam trainer</title>");
    writeFileSync(join(d, "assets", "app.css"), "body{}");
    writeFileSync(join(d, "..", "secret.txt"), "outside");
    return d;
  };

  it("answers / with the page and an asset with its own type, beside the API", async () => {
    const port = await start(site());
    expect(await get(port, "/")).toMatchObject({ status: 200, type: "text/html; charset=utf-8", text: "<title>Putnam trainer</title>" });
    expect(await get(port, "/assets/app.css")).toMatchObject({ status: 200, type: "text/css" });
    expect((await get(port, "/api/events")).status).toBe(200);
  });

  it("refuses a path that climbs out of the folder and a missing file", async () => {
    const dir = site();
    const port = await start(dir);
    expect((await get(port, "/..%2Fsecret.txt")).status).toBe(404);
    expect((await get(port, "/../secret.txt")).status).toBe(404);
    expect((await get(port, "/nope.js")).status).toBe(404);
  });

  it("serves only the API when no built app is given", async () => {
    const port = await start();
    expect((await get(port, "/")).status).toBe(404);
  });
});
