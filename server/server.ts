// Local progress store: GET /api/events returns attempts.jsonl, POST /api/events appends and fsyncs.
// Run with `npm run server`; the data folder defaults to ~/Documents/Putnam Trainer.
import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, unlinkSync, writeSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseJsonl } from "../src/log.ts";

const KEEP_BACKUPS = 30;
const MAX_BODY = 1_000_000;

const localDay = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export interface ServerOptions {
  dir: string;
  now?: () => Date;
}

export function createApp({ dir, now = () => new Date() }: ServerOptions): Server {
  const file = join(dir, "attempts.jsonl");
  const backups = join(dir, "backups");
  mkdirSync(backups, { recursive: true });

  const read = (): string => (existsSync(file) ? readFileSync(file, "utf8") : "");
  const idsIn = (text: string): Set<string> => {
    const ids = new Set<string>();
    for (const l of text.split("\n")) {
      try {
        const id = (JSON.parse(l) as { id?: unknown }).id;
        if (typeof id === "string") ids.add(id);
      } catch {
        // a bad line is reported by the app on load; it holds no id to remember
      }
    }
    return ids;
  };
  const ids = idsIn(read());

  // One copy per day, taken before the first write of that day; the newest 30 stay.
  const backup = (): void => {
    if (!existsSync(file)) return;
    const target = join(backups, `attempts-${localDay(now())}.jsonl`);
    if (!existsSync(target)) copyFileSync(file, target);
    const all = readdirSync(backups).filter((f) => /^attempts-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort();
    for (const old of all.slice(0, Math.max(0, all.length - KEEP_BACKUPS))) unlinkSync(join(backups, old));
  };

  const append = (lines: string[]): void => {
    const current = read();
    const fd = openSync(file, "a");
    try {
      // A crash can leave a last line without its newline; start on a fresh line so it cannot swallow ours.
      const lead = current !== "" && !current.endsWith("\n") ? "\n" : "";
      writeSync(fd, lead + lines.map((l) => `${l}\n`).join(""));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  };

  backup();
  return createServer((req, res) => {
    const send = (status: number, body: string, type = "application/json"): void => {
      res.writeHead(status, { "Content-Type": type });
      res.end(body);
    };
    // Reject requests whose Host is not this machine's loopback name, which blocks DNS rebinding.
    const host = (req.headers.host ?? "").replace(/:\d+$/, "");
    if (host !== "127.0.0.1" && host !== "localhost") return send(403, '{"error":"forbidden host"}');
    if (req.url !== "/api/events") return send(404, '{"error":"not found"}');

    if (req.method === "GET") return send(200, read(), "application/x-ndjson");
    if (req.method !== "POST") return send(405, '{"error":"method not allowed"}');
    // Only non-simple content types force a browser preflight, so a foreign web page cannot post here.
    if (!(req.headers["content-type"] ?? "").startsWith("application/x-ndjson")) return send(415, '{"error":"send application/x-ndjson"}');

    let body = "";
    let tooBig = false;
    req.on("data", (c: Buffer) => {
      body += c.toString("utf8");
      if (body.length > MAX_BODY) tooBig = true;
    });
    req.on("end", () => {
      if (tooBig) return send(413, '{"error":"body too large"}');
      const parsed = parseJsonl(body);
      if (parsed.issues.length > 0) return send(400, JSON.stringify({ error: "invalid lines", issues: parsed.issues.map((i) => ({ line: i.line, message: i.message })) }));
      const fresh: string[] = [];
      let skipped = 0;
      for (const l of body.split("\n")) {
        if (!l.trim()) continue;
        const id = (JSON.parse(l) as { id: string }).id;
        if (ids.has(id)) skipped++;
        else {
          ids.add(id);
          fresh.push(l);
        }
      }
      if (fresh.length > 0) {
        backup();
        append(fresh);
      }
      send(200, JSON.stringify({ appended: fresh.length, skipped }));
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.env.PUTNAM_DATA_DIR ?? join(homedir(), "Documents", "Putnam Trainer");
  const port = Number(process.env.PORT ?? 5179);
  mkdirSync(dir, { recursive: true });
  createApp({ dir }).listen(port, "127.0.0.1", () => console.log(`Putnam Trainer data: ${dir}\nListening on http://127.0.0.1:${port}`));
}
