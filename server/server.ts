// Local progress store: GET /api/events returns attempts.jsonl, POST /api/events appends and fsyncs.
// Run with `npm run server`; the data folder defaults to ~/Documents/Putnam Trainer.
import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { homedir } from "node:os";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { decodeLine } from "../src/log.ts";
import { REVIEW_DAILY_LIMIT } from "../src/rules.ts";
import { fetchProblemPdf, lookupKey, reviewProof, type ReviewRequest } from "./review.ts";

const KEEP_BACKUPS = 30;
const MAX_BODY = 1_000_000;

const localDay = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
/** True when the connection itself came from this machine, whatever Host header it carries (a dev proxy may forward others). */
export const fromThisMachine = (address: string | undefined): boolean => address !== undefined && LOOPBACK.has(address);

/**
 * The dev proxy's bypass hook: returning false makes Vite answer 404 instead of forwarding. Started with --host, the
 * dev server would otherwise pass any visitor's statement request on from this machine's own loopback address.
 */
export const refuseStatementsFromElsewhere = (req: { url?: string; socket: { remoteAddress?: string } }): false | undefined =>
  (req.url?.startsWith("/api/statements") || req.url?.startsWith("/api/review")) && !fromThisMachine(req.socket.remoteAddress) ? false : undefined;

export interface ServerOptions {
  dir: string;
  /** The private statement cache written by `npm run statements:import`; absent in tests that do not use it. */
  statementsFile?: string;
  now?: () => Date;
  /** Replaced only by tests, to make the flush after a complete write fail. */
  flush?: (fd: number) => void;
  /** A built app folder (vite build) to serve beside the API, so one process is the whole trainer; absent, only the API answers. */
  staticDir?: string;
  /** Replaced only by tests: the key lookup, the Anthropic endpoint and the PDF fetch, so no test reaches the real API. */
  review?: { getKey?: () => Promise<string | undefined>; baseURL?: string; fetchPdf?: (urls: string[]) => Promise<Buffer> };
}

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".png": "image/png", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf" };

/** The file a GET path names inside the built app folder, or undefined when it names nothing there. */
function staticFile(dir: string, urlPath: string): string | undefined {
  let rel: string;
  try {
    rel = decodeURIComponent(urlPath);
  } catch {
    return undefined;
  }
  const root = normalize(dir + sep);
  const file = normalize(join(dir, rel === "/" ? "index.html" : rel));
  if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) return undefined;
  return file;
}

export function createApp({ dir, statementsFile, now = () => new Date(), flush = fsyncSync, staticDir, review = {} }: ServerOptions): Server {
  const file = join(dir, "attempts.jsonl");
  const backups = join(dir, "backups");
  mkdirSync(backups, { recursive: true });

  const read = (): string => (existsSync(file) ? readFileSync(file, "utf8") : "");
  // Only lines the app can read count as stored, so a malformed line never blocks a corrected line with the same id.
  const idsIn = (text: string): Set<string> => {
    const found = new Set<string>();
    for (const l of text.split("\n")) {
      const d = l.trim() === "" ? undefined : decodeLine(l);
      if (d && d.kind !== "bad") found.add(d.id);
    }
    return found;
  };

  // One copy per day, taken before the first write and again after it if none exists yet, so a first day is covered; the newest 30 stay.
  const backup = (): void => {
    if (!existsSync(file)) return;
    const target = join(backups, `attempts-${localDay(now())}.jsonl`);
    if (!existsSync(target)) copyFileSync(file, target);
    const all = readdirSync(backups).filter((f) => /^attempts-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort();
    for (const old of all.slice(0, Math.max(0, all.length - KEEP_BACKUPS))) unlinkSync(join(backups, old));
  };
  const tryBackup = (): void => {
    try {
      backup();
    } catch (e) {
      // A failed copy must not block saving progress; the next write tries again.
      console.error("backup failed:", (e as Error).message);
    }
  };

  const append = (lines: string[]): void => {
    const current = read();
    // A crash can leave a last line without its newline; start on a fresh line so it cannot swallow ours.
    const lead = current !== "" && !current.endsWith("\n") ? "\n" : "";
    const bytes = Buffer.from(lines.length === 0 ? "" : lead + lines.map((l) => `${l}\n`).join(""), "utf8");
    const fd = openSync(file, "a");
    try {
      // writeSync may write less than asked; keep going until every byte is down, then flush.
      for (let off = 0; off < bytes.length; ) off += writeSync(fd, bytes, off);
      flush(fd);
    } finally {
      closeSync(fd);
    }
  };

  // Reviews used today, kept beside the log so a restart does not reset the cap.
  const usageFile = join(dir, "review-usage.json");
  const usedToday = (): number => {
    try {
      const u = JSON.parse(readFileSync(usageFile, "utf8")) as { day?: string; count?: number };
      return u.day === localDay(now()) && typeof u.count === "number" ? u.count : 0;
    } catch {
      return 0;
    }
  };
  const countReview = (): void => writeFileSync(usageFile, JSON.stringify({ day: localDay(now()), count: usedToday() + 1 }));
  const getKey = review.getKey ?? lookupKey;
  let reviewing = false;

  tryBackup();
  return createServer((req, res) => {
    const send = (status: number, body: string, type = "application/json"): void => {
      if (res.headersSent) return;
      res.writeHead(status, { "Content-Type": type });
      res.end(body);
    };
    const fail = (e: unknown): void => send(500, JSON.stringify({ error: `server error: ${(e as Error).message}` }));
    // Reject requests whose Host is not this machine's loopback name, which blocks DNS rebinding.
    const host = (req.headers.host ?? "").replace(/:\d+$/, "");
    if (host !== "127.0.0.1" && host !== "localhost") return send(403, '{"error":"forbidden host"}');
    if (req.url === "/api/statements") {
      // Read-only and local: the cache holds MAA-copyright text for this machine's own use.
      if (!fromThisMachine(req.socket.remoteAddress)) return send(403, '{"error":"forbidden"}');
      if (req.method !== "GET") return send(405, '{"error":"method not allowed"}');
      if (!statementsFile || !existsSync(statementsFile)) return send(404, '{"error":"no private statement cache; run npm run statements:import"}');
      try {
        return send(200, readFileSync(statementsFile, "utf8"));
      } catch (e) {
        return fail(e);
      }
    }
    if (req.url === "/api/review") {
      // Loopback only: a review spends the key's money and reads the proof the page sends.
      if (!fromThisMachine(req.socket.remoteAddress)) return send(403, '{"error":"forbidden"}');
      if (req.method === "GET") {
        return void getKey().then((k) => send(200, JSON.stringify({ keyFound: k !== undefined, today: usedToday(), limit: REVIEW_DAILY_LIMIT })), fail);
      }
      if (req.method !== "POST") return send(405, '{"error":"method not allowed"}');
      if (!(req.headers["content-type"] ?? "").startsWith("application/json")) return send(415, '{"error":"send application/json"}');
      const chunks: Buffer[] = [];
      let size = 0;
      let tooBig = false;
      req.on("data", (c: Buffer) => {
        if (tooBig) return;
        size += c.length;
        if (size > MAX_BODY) {
          tooBig = true;
          chunks.length = 0;
          res.setHeader("Connection", "close");
          send(413, '{"error":"body too large"}');
          return;
        }
        chunks.push(c);
      });
      req.on("error", fail);
      req.on("end", () => {
        if (tooBig) return;
        void (async () => {
          let body: Partial<ReviewRequest>;
          try {
            body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Partial<ReviewRequest>;
          } catch {
            return send(400, '{"error":"invalid json"}');
          }
          if (typeof body.proof !== "string" || body.proof.trim() === "" || typeof body.label !== "string" || !Array.isArray(body.urls) || !body.urls.every((u) => typeof u === "string") || body.urls.length === 0) {
            return send(400, '{"error":"send label, urls and proof"}');
          }
          const key = await getKey();
          if (!key) return send(503, JSON.stringify({ error: "no key", reason: "no-key" }));
          if (usedToday() >= REVIEW_DAILY_LIMIT) return send(429, JSON.stringify({ error: `the ${REVIEW_DAILY_LIMIT} reviews for today are used`, reason: "cap" }));
          if (reviewing) return send(429, JSON.stringify({ error: "a review is already running", reason: "busy" }));
          reviewing = true;
          try {
            let pdf: Buffer;
            try {
              pdf = await (review.fetchPdf ?? fetchProblemPdf)(body.urls);
            } catch (e) {
              return send(502, JSON.stringify({ error: (e as Error).message, reason: "pdf" }));
            }
            countReview();
            const result = await reviewProof({ problemId: String(body.problemId ?? ""), label: body.label, urls: body.urls, proof: body.proof }, { apiKey: key, pdf, ...(review.baseURL ? { baseURL: review.baseURL } : {}) });
            return send(200, JSON.stringify(result));
          } catch (e) {
            return send(502, JSON.stringify({ error: (e as Error).message, reason: "api" }));
          } finally {
            reviewing = false;
          }
        })().catch(fail);
      });
      return;
    }
    if (staticDir && (req.method === "GET" || req.method === "HEAD") && !(req.url ?? "").startsWith("/api/")) {
      const file = staticFile(staticDir, (req.url ?? "/").split("?")[0] ?? "/");
      if (!file) return send(404, '{"error":"not found"}');
      res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" });
      return res.end(req.method === "HEAD" ? undefined : readFileSync(file));
    }
    if (req.url !== "/api/events") return send(404, '{"error":"not found"}');

    if (req.method === "GET") {
      try {
        return send(200, read(), "application/x-ndjson");
      } catch (e) {
        return fail(e);
      }
    }
    if (req.method !== "POST") return send(405, '{"error":"method not allowed"}');
    // Only non-simple content types force a browser preflight, so a foreign web page cannot post here.
    if (!(req.headers["content-type"] ?? "").startsWith("application/x-ndjson")) return send(415, '{"error":"send application/x-ndjson"}');

    // Count bytes as they arrive and decode once at the end: a UTF-8 character can straddle two chunks.
    const chunks: Buffer[] = [];
    let size = 0;
    let tooBig = false;
    req.on("data", (c: Buffer) => {
      if (tooBig) return;
      size += c.length;
      if (size > MAX_BODY) {
        tooBig = true;
        chunks.length = 0;
        // Answer and keep draining without buffering: destroying the socket here can reset it before the 413 arrives.
        res.setHeader("Connection", "close");
        send(413, '{"error":"body too large"}');
        return;
      }
      chunks.push(c);
    });
    req.on("error", fail);
    req.on("end", () => {
      if (tooBig) return;
      try {
        const body = Buffer.concat(chunks).toString("utf8");
        const decoded = body
          .split("\n")
          .map((line, i) => ({ line, i: i + 1 }))
          .filter((x) => x.line.trim() !== "")
          .map((x) => ({ ...x, d: decodeLine(x.line) }));
        const bad = decoded.filter((x) => x.d.kind === "bad");
        if (bad.length > 0) return send(400, JSON.stringify({ error: "invalid lines", issues: bad.map((x) => ({ line: x.i, message: x.d.kind === "bad" ? x.d.message : "" })) }));
        const fresh: { line: string; id: string }[] = [];
        let skipped = 0;
        // The file is the only record of what is stored, so a retry after a partly written batch skips the lines that did land.
        const seen = idsIn(read());
        for (const x of decoded) {
          if (x.d.kind === "bad") continue;
          if (seen.has(x.d.id)) skipped++;
          else {
            seen.add(x.d.id);
            fresh.push({ line: x.line, id: x.d.id });
          }
        }
        if (fresh.length > 0) {
          tryBackup();
          append(fresh.map((f) => f.line));
          tryBackup();
        } else if (skipped > 0) {
          // Lines left by an earlier failed request may not have been flushed; flush before saying they are saved.
          append([]);
          tryBackup();
        }
        send(200, JSON.stringify({ appended: fresh.length, skipped }));
      } catch (e) {
        fail(e);
      }
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.env.PUTNAM_DATA_DIR ?? join(homedir(), "Documents", "Putnam Trainer");
  const port = Number(process.env.PORT ?? 5179);
  mkdirSync(dir, { recursive: true });
  const statementsFile = process.env.PUTNAM_STATEMENTS_FILE ?? fileURLToPath(new URL("../content/private/statements/statements.json", import.meta.url));
  const built = join(fileURLToPath(new URL("..", import.meta.url)), "dist");
  createApp({ dir, statementsFile, ...(existsSync(join(built, "index.html")) ? { staticDir: built } : {}) }).listen(port, "127.0.0.1", () => console.log(`Putnam Trainer data: ${dir}\nListening on http://127.0.0.1:${port}`));
}
