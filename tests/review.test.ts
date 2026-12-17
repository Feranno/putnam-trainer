import { existsSync, fsyncSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../server/server.ts";
import { decodeLine, parseJsonl } from "../src/log.ts";
import { plan } from "../src/plan.ts";
import { IdbStore } from "../src/storage/idbStore.ts";
import { Log } from "./helpers.ts";

const ok = '{"v":1,"id":"e1","at":"2026-12-08T09:00:00-08:00","type":"attempt.started","attemptId":"a1","problemId":"own-alg-01","mode":"learn"}';

// Review finding canonical-log-decoder: replay, server and browser store read a line the same way.
describe("decodeLine", () => {
  it("classifies a known event, a future event and a bad line", () => {
    expect(decodeLine(ok)).toMatchObject({ kind: "event", id: "e1" });
    expect(decodeLine('{"v":1,"id":"f1","at":"2026-12-08T09:00:00-08:00","type":"coach.noted"}')).toEqual({ kind: "future", id: "f1" });
    expect(decodeLine('{"v":2,"id":"f2","at":"2026-12-08T09:00:00-08:00","type":"attempt.started"}')).toEqual({ kind: "future", id: "f2" });
    expect(decodeLine("{nope")).toMatchObject({ kind: "bad", code: "malformed-json" });
    expect(decodeLine(ok.replace('"mode":"learn"', '"mode":"zzz"'))).toMatchObject({ kind: "bad", code: "malformed-event" });
  });
  it("counts a future line as ignored and not as an issue", () => {
    const p = parseJsonl(`${ok}\n{"v":1,"id":"f1","at":"2026-12-08T09:00:00-08:00","type":"coach.noted"}\n{bad\n`);
    expect(p.events).toHaveLength(1);
    expect(p.ignored).toBe(1);
    expect(p.issues.map((i) => i.line)).toEqual([3]);
  });
});

// Review finding browser-append-order: a duplicate consumes no position, so a later row never ties with an earlier one.
describe("browser store order", () => {
  it("keeps appended order across a duplicate and a same-batch tie-breaker, and refuses a bad line", async () => {
    const store = new IdbStore(new IDBFactory());
    const mk = (id: string) => ok.replace('"id":"e1"', `"id":"${id}"`);
    await store.append(`${mk("zz")}\n${mk("aa")}\n`);
    await store.append(`${mk("zz")}\n${mk("mm")}\n`); // the duplicate comes before a new row
    await store.append(`${mk("bb")}\n`); // sorts before "mm" by id, and must still follow it
    expect((await store.load()).split("\n").filter(Boolean).map((l) => JSON.parse(l).id)).toEqual(["zz", "aa", "mm", "bb"]);
    await expect(store.append("{bad\n")).rejects.toThrow();
    expect((await store.load()).split("\n").filter(Boolean)).toHaveLength(4);
  });
});

// Review findings file-request-bytes and initial-daily-backup.
describe("file server edge cases", () => {
  const dirs: string[] = [];
  const servers: ReturnType<typeof createApp>[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  const start = async (): Promise<{ dir: string; port: number }> => {
    const dir = mkdtempSync(join(tmpdir(), "putnam-review-"));
    dirs.push(dir);
    const s = createApp({ dir, now: () => new Date(2026, 11, 16, 10) });
    servers.push(s);
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    return { dir, port: (s.address() as AddressInfo).port };
  };
  const post = (port: number, chunks: Buffer[]): Promise<{ status: number; text: string }> =>
    new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, path: "/api/events", method: "POST", headers: { Host: `127.0.0.1:${port}`, "Content-Type": "application/x-ndjson" } }, (res) => {
        let text = "";
        res.on("data", (c: Buffer) => (text += c.toString()));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text }));
      });
      req.on("error", reject);
      for (const c of chunks) req.write(c);
      req.end();
    });

  it("keeps a multi-byte character that arrives split across two chunks", async () => {
    const { dir, port } = await start();
    const line = Buffer.from(ok.replace('"mode":"learn"', '"mode":"learn","note":"π"'), "utf8");
    const cut = line.indexOf(0xcf) + 1; // between the two bytes of the character
    const r = await post(port, [line.subarray(0, cut), Buffer.concat([line.subarray(cut), Buffer.from("\n")])]);
    expect(r.status).toBe(200);
    expect(readFileSync(join(dir, "attempts.jsonl"), "utf8")).toContain("π");
  });

  it("measures the limit in bytes, not characters", async () => {
    const { dir, port } = await start();
    const r = await post(port, [Buffer.alloc(600_000, 0xcf), Buffer.alloc(400_001, 0xcf)]); // 500,000 characters would be under the limit
    expect(r.status).toBe(413);
    expect(JSON.parse(r.text)).toEqual({ error: "body too large" });
    expect(existsSync(join(dir, "attempts.jsonl"))).toBe(false);
  });

  it("backs up an existing log when the server starts, before any write", async () => {
    const dir = mkdtempSync(join(tmpdir(), "putnam-review-"));
    dirs.push(dir);
    writeFileSync(join(dir, "attempts.jsonl"), `${ok}\n`);
    servers.push(createApp({ dir, now: () => new Date(2026, 11, 16, 10) }));
    expect(readFileSync(join(dir, "backups", "attempts-2026-12-16.jsonl"), "utf8")).toBe(`${ok}\n`);
  });

  it("retries a partly written batch without duplicating the lines that landed", async () => {
    const { dir, port } = await start();
    const mk = (id: string) => ok.replace('"id":"e1"', `"id":"${id}"`);
    const batch = ["r1", "r2", "r3", "r4"].map(mk);
    writeFileSync(join(dir, "attempts.jsonl"), `${batch.slice(0, 2).join("\n")}\n`); // what a failed append leaves behind
    const r = await post(port, [Buffer.from(`${batch.join("\n")}\n`)]);
    expect(JSON.parse(r.text)).toEqual({ appended: 2, skipped: 2 });
    expect(readFileSync(join(dir, "attempts.jsonl"), "utf8")).toBe(`${batch.join("\n")}\n`);
  });

  it("takes the first day's backup on a retry that only has to flush lines a failed flush left behind", async () => {
    const dir = mkdtempSync(join(tmpdir(), "putnam-review-"));
    dirs.push(dir);
    let failFlush = true;
    const s = createApp({ dir, now: () => new Date(2026, 11, 16, 10), flush: (fd) => { if (failFlush) throw new Error("disk full"); fsyncSync(fd); } });
    servers.push(s);
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    const port = (s.address() as AddressInfo).port;
    const body = Buffer.from(`${ok}\n`);
    expect((await post(port, [body])).status).toBe(500);
    expect(readFileSync(join(dir, "attempts.jsonl"), "utf8")).toBe(`${ok}\n`); // written, not flushed
    failFlush = false;
    expect(JSON.parse((await post(port, [body])).text)).toEqual({ appended: 0, skipped: 1 });
    expect(readFileSync(join(dir, "backups", "attempts-2026-12-16.jsonl"), "utf8")).toBe(`${ok}\n`);
  });

  it("covers the first day: after the first write today's backup exists", async () => {
    const { dir, port } = await start();
    expect(readdirSync(join(dir, "backups"))).toEqual([]);
    await post(port, [Buffer.from(`${ok}\n`)]);
    expect(readFileSync(join(dir, "backups", "attempts-2026-12-16.jsonl"), "utf8")).toBe(`${ok}\n`);
  });
});

// Review finding placement-packet-ownership: only attempts inside the open placement packet feed placement.
describe("placement ownership", () => {
  it("ignores a placement-mode attempt made outside the packet and after it closes", () => {
    const log = new Log();
    log.attempt("own-alg-02", { mode: "placement", minutes: 10 }); // no packet yet
    log.add("packet.started", { packetId: "pl", kind: "placement", problemIds: ["own-alg-01", "own-alg-02"] });
    log.attempt("own-alg-01", { mode: "placement", minutes: 10 });
    log.add("packet.finished", { packetId: "pl", minutes: 20 });
    log.attempt("own-alg-02", { mode: "placement", minutes: 10 }); // after it closed
    const s = log.state();
    expect(s.placement.results.map((r) => r.problemId)).toEqual(["own-alg-01"]);
  });
});

describe("placement packet replacement", () => {
  it("does not credit an attempt of an earlier placement packet to a newer one", () => {
    const log = new Log();
    log.add("packet.started", { packetId: "pl1", kind: "placement", problemIds: ["own-alg-01"] });
    const a = log.add("attempt.started", { problemId: "own-alg-01", mode: "placement" });
    log.add("packet.started", { packetId: "pl2", kind: "placement", problemIds: ["own-alg-01"] });
    log.tick(10);
    log.add("attempt.finished", { attemptId: a, outcome: "solved" });
    expect(log.state().placement.results).toEqual([]);
  });
});

// Review findings week-eight-comparison and weekly-session-half.
describe("week 8 comparison and session half", () => {
  it("records a re-solve only when it is solved, from week 8, and has first-idea times", () => {
    const log = new Log("2026-12-07");
    log.attempt("own-alg-01", { idea: 5, minutes: 8 });
    log.day("2027-01-05"); // week 5: too early
    log.attempt("own-alg-01", { mode: "resolve", idea: 2, minutes: 4 });
    expect(log.state().resolveComparisons).toHaveLength(0);
    log.day("2027-01-30"); // week 8
    log.attempt("own-alg-01", { mode: "resolve", idea: 2, minutes: 10, outcome: "read-solution" });
    expect(log.state().resolveComparisons).toHaveLength(0);
    log.attempt("own-alg-01", { mode: "resolve", idea: 2, minutes: 4 });
    expect(log.state().resolveComparisons).toMatchObject([{ problemId: "own-alg-01", thenMinutes: 5, nowMinutes: 2 }]);
  });

  it("offers only a full, untouched Putnam half", () => {
    const log = new Log("2026-12-07").settings({ experience: "some" }).placeAt(6).openProofGate();
    for (let n = 1; n <= 3; n++) {
      log.addProblem({ id: `own-sess-${n}`, label: `s${n}`, tracks: ["algebra"], level: 6, rating: 1750 });
      log.attempt(`own-sess-${n}`, { minutes: 20 });
    }
    const putnam = (n: number) => ({ id: `putnam-2020-a${n}`, source: "putnam", label: `P ${n}`, kind: "proof", tracks: ["algebra"], level: n <= 2 ? 7 : n <= 4 ? 8 : 9, rating: n <= 2 ? 1900 : n <= 4 ? 2050 : 2200 });
    for (let n = 1; n <= 5; n++) log.addProblem(putnam(n));
    expect(plan(log.state(), "2027-01-30").items.some((i) => i.kind === "session")).toBe(false);
    log.addProblem(putnam(6));
    expect(plan(log.state(), "2027-01-30").items.some((i) => i.kind === "session")).toBe(true);
    log.attempt("putnam-2020-a3", { minutes: 20, outcome: "partial", selfGrade: 1 });
    expect(plan(log.state(), "2027-01-30").items.some((i) => i.kind === "session")).toBe(false);
  });
});
