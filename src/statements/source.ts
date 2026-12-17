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

const ATTEMPTS = 5;
/** A pause after each successful Web Archive read keeps the import well under its rate limit. */
const POLITE_MS = 3000;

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
        const tex = await this.get(url);
        return { tex, via: "archive", url };
      } catch (e) {
        if (isCertificateFailure(e)) {
          // One expired certificate affects every year; skip the direct attempt for the rest of this run.
          this.directBlocked = true;
          this.log(`the archive's certificate does not verify (${certCode(e)}); reading Web Archive copies instead`);
        } else this.log(`${url}: ${(e as Error).message}; trying the Web Archive copy`);
      }
    }
    return this.fromWebArchive(url);
  }

  private async fromWebArchive(url: string): Promise<Fetched> {
    // A timestamp far in the future makes the Web Archive answer with its newest snapshot; "id_" asks for the original bytes.
    const wayback = `${WEB_ARCHIVE}29991231000000id_/${url}`;
    let last: unknown;
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      try {
        const { text, finalUrl } = await this.getWithUrl(wayback);
        if (!text.trimStart().startsWith("\\documentclass")) throw new SourceError("the Web Archive answered with a page that is not the TeX file");
        await this.sleep(POLITE_MS);
        return { tex: text, via: "web-archive", url: finalUrl };
      } catch (e) {
        last = e;
        this.log(`${wayback}: ${(e as Error).message} (attempt ${attempt} of ${ATTEMPTS})`);
        // The Web Archive limits request rates (429); wait as long as it asks, or longer with each attempt.
        if (attempt < ATTEMPTS) await this.sleep((e as SourceError).retryAfterMs ?? attempt * 20_000);
      }
    }
    throw new SourceError(`could not read ${url} directly or from the Web Archive: ${(last as Error).message}`);
  }

  private async get(url: string): Promise<string> {
    return (await this.getWithUrl(url)).text;
  }

  private async getWithUrl(url: string): Promise<{ text: string; finalUrl: string }> {
    if (!/\/putnam-archive\/\d{4}\.tex$/.test(url)) throw new SourceError(`refusing to fetch ${url}: only yearly statement files are read`);
    const res = await this.fetchImpl(url, { redirect: "follow", signal: AbortSignal.timeout(60_000), headers: { "User-Agent": "putnam-trainer-statement-import (private personal copy)" } });
    if (!res.ok) {
      const ra = Number(res.headers.get("retry-after"));
      throw new SourceError(`HTTP ${res.status}`, Number.isFinite(ra) && ra > 0 ? Math.min(ra, 300) * 1000 : undefined);
    }
    return { text: await res.text(), finalUrl: res.url || url };
  }
}

function certCode(e: unknown): string {
  for (let c: unknown = e; typeof c === "object" && c !== null; c = (c as { cause?: unknown }).cause) {
    const code = (c as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return "certificate error";
}
