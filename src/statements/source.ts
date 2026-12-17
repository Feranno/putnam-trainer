/**
 * Where the yearly TeX files come from. The archive's own HTTPS address is tried first; if it cannot be
 * reached or its certificate does not verify, the Web Archive copy is read instead. Certificate checks are
 * never relaxed: this module has no option, agent or environment path that does so, and refuses to run when
 * the process was started with NODE_TLS_REJECT_UNAUTHORIZED=0.
 */
export const ARCHIVE_BASE = "https://kskedlaya.org/putnam-archive/";
export const WEB_ARCHIVE = "https://web.archive.org/web/";

/** The statements file of a year. Solutions files (`YYYYs.tex`, `YYYYs.pdf`) are never read, only linked. */
export const statementsUrl = (year: number): string => `${ARCHIVE_BASE}${year}.tex`;
export const pdfUrl = (year: number): string => `${ARCHIVE_BASE}${year}.pdf`;
/** A link, never fetched by the importer; the Web Archive redirects "/web/2/" to its newest snapshot. */
export const pdfArchiveUrl = (year: number): string => `${WEB_ARCHIVE}2/${pdfUrl(year)}`;
/** The archive posts solutions for 1995 and later years. */
export const solutionUrl = (year: number): string | undefined => (year >= 1995 ? `${ARCHIVE_BASE}${year}s.pdf` : undefined);

export type Via = "archive" | "web-archive";

export interface Fetched {
  tex: string;
  via: Via;
  /** The address that answered; for the Web Archive this carries the snapshot time. */
  url: string;
}

export interface SourceOptions {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
  env?: Record<string, string | undefined>;
}

export class SourceError extends Error {
  override name = "SourceError";
  readonly retryAfterMs: number | undefined;
  constructor(message: string, retryAfterMs?: number) {
    super(message);
    this.retryAfterMs = retryAfterMs;
  }
}

/** The Web Archive is rate limiting this client: the import stops instead of starting the next year on a fresh budget. */
export class RateLimited extends SourceError {
  override name = "RateLimited";
}

/** A wait longer than this is treated as a refusal, not a pause. */
const MAX_WAIT_MS = 5 * 60_000;
const MAX_HOPS = 5;
const ATTEMPTS = 5;
/** A pause after each successful Web Archive read keeps the import well under its rate limit. */
const POLITE_MS = 3000;

/**
 * The only addresses a read may touch, checked before each request and each redirect: this year's statements file
 * over HTTPS on the archive, or the Web Archive's raw copy of that same file. Anything else (a solutions file,
 * another year, plain http, another host) is refused, so a redirect cannot lead a read off the approved path.
 */
export function approvedUrl(url: string, year: number): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port || u.search || u.hash) return false;
  const file = `putnam-archive/${year}\\.tex`;
  if (u.hostname === "kskedlaya.org" || u.hostname === "www.kskedlaya.org") return u.pathname === `/putnam-archive/${year}.tex`;
  if (u.hostname === "web.archive.org") return new RegExp(`^/web/\\d{1,14}id_/https?://(www\\.)?kskedlaya\\.org/${file}$`).test(u.pathname);
  return false;
}

/** Milliseconds a Retry-After header asks for, in either of its forms (seconds or an HTTP date). */
export function retryAfterMs(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const secs = Number(value);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

const CERT_CODES = /^(CERT_|DEPTH_ZERO|UNABLE_TO_|SELF_SIGNED|ERR_TLS_CERT|HOSTNAME_MISMATCH)/;

/** True when a fetch failed because the server's certificate did not verify (an expired one included). */
export function isCertificateFailure(e: unknown): boolean {
  for (let c: unknown = e; c instanceof Error || (typeof c === "object" && c !== null); c = (c as { cause?: unknown }).cause) {
    const code = (c as { code?: unknown }).code;
    if (typeof code === "string" && CERT_CODES.test(code)) return true;
  }
  return false;
}

export class YearSource {
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly log: (line: string) => void;
  private directBlocked = false;

  constructor({ fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {}, env = process.env }: SourceOptions = {}) {
    if (env.NODE_TLS_REJECT_UNAUTHORIZED === "0") {
      throw new SourceError("NODE_TLS_REJECT_UNAUTHORIZED=0 is set; certificate checks must stay on. Unset it and run again.");
    }
    this.fetchImpl = fetchImpl;
    this.sleep = sleep;
    this.log = log;
  }

  async fetchYear(year: number): Promise<Fetched> {
    const url = statementsUrl(year);
    if (!this.directBlocked) {
      try {
        const { text, finalUrl } = await this.getApproved(url, year);
        return { tex: text, via: viaOf(finalUrl), url: finalUrl };
      } catch (e) {
        if (isCertificateFailure(e)) {
          // One expired certificate affects every year; skip the direct attempt for the rest of this run.
          this.directBlocked = true;
          this.log(`the archive's certificate does not verify (${certCode(e)}); reading Web Archive copies instead`);
        } else this.log(`${url}: ${(e as Error).message}; trying the Web Archive copy`);
      }
    }
    return this.fromWebArchive(url, year);
  }

  private async fromWebArchive(url: string, year: number): Promise<Fetched> {
    // A timestamp far in the future makes the Web Archive answer with its newest snapshot; "id_" asks for the original bytes.
    const wayback = `${WEB_ARCHIVE}29991231000000id_/${url}`;
    let last: unknown;
    // A transport failure after a 429 must not hide the rate limit: the importer stops the run only on RateLimited.
    let limited: RateLimited | undefined;
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      try {
        const { text, finalUrl } = await this.getApproved(wayback, year);
        if (!text.trimStart().startsWith("\\documentclass")) throw new SourceError("the Web Archive answered with a page that is not the TeX file");
        await this.sleep(POLITE_MS);
        return { tex: text, via: viaOf(finalUrl), url: finalUrl };
      } catch (e) {
        last = e;
        if (e instanceof RateLimited) limited = e;
        if (e instanceof RateLimited && (e.retryAfterMs ?? 0) > MAX_WAIT_MS) throw e;
        this.log(`${wayback}: ${(e as Error).message} (attempt ${attempt} of ${ATTEMPTS})`);
        // The Web Archive limits request rates (429); wait as long as it asks, or longer with each attempt.
        if (attempt < ATTEMPTS) await this.sleep((e as SourceError).retryAfterMs ?? attempt * 20_000);
      }
    }
    if (limited) throw limited;
    throw new SourceError(`could not read ${url} directly or from the Web Archive: ${(last as Error).message}`);
  }

  /** Follows redirects by hand so that every address, the first and each hop, passes approvedUrl before it is requested. */
  private async getApproved(start: string, year: number): Promise<{ text: string; finalUrl: string }> {
    let url = start;
    for (let hop = 0; hop <= MAX_HOPS; hop++) {
      if (!approvedUrl(url, year)) throw new SourceError(`refusing ${url}: only the ${year} statements file is read`);
      const res = await this.fetchImpl(url, { redirect: "manual", signal: AbortSignal.timeout(60_000), headers: { "User-Agent": "putnam-trainer-statement-import (private personal copy)" } });
      if (res.status >= 300 && res.status < 400) {
        const next = res.headers.get("location");
        if (!next) throw new SourceError(`HTTP ${res.status} without a location`);
        url = new URL(next, url).href;
        continue;
      }
      if (res.status === 429) throw new RateLimited("HTTP 429", retryAfterMs(res.headers.get("retry-after")));
      if (!res.ok) throw new SourceError(`HTTP ${res.status}`);
      return { text: await res.text(), finalUrl: url };
    }
    throw new SourceError(`more than ${MAX_HOPS} redirects from ${start}`);
  }
}

/** Where a read really came from: the address that answered, not the one first asked. */
function viaOf(finalUrl: string): Via {
  return new URL(finalUrl).hostname === "web.archive.org" ? "web-archive" : "archive";
}

function certCode(e: unknown): string {
  for (let c: unknown = e; typeof c === "object" && c !== null; c = (c as { cause?: unknown }).cause) {
    const code = (c as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return "certificate error";
}
