import { describe, expect, it } from "vitest";
import { YearSource, isCertificateFailure, solutionUrl, statementsUrl, type SourceOptions } from "../../src/statements/source.ts";

// Task words: "use the site once it renews, otherwise Web Archive copies; never disable certificate checks";
// "never copy solutions, only link them".
const TEX = "\\documentclass{x}\n\\begin{document}\n\\end{document}\n";

const certError = (): Error => Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("certificate has expired"), { code: "CERT_HAS_EXPIRED" }) });
const ok = (url: string, body = TEX): Response => Object.defineProperty(new Response(body, { status: 200 }), "url", { value: url });

function harness(handler: (url: string) => Response | Error, options: Partial<SourceOptions> = {}) {
  const requests: { url: string; init: RequestInit | undefined }[] = [];
  const waits: number[] = [];
  const logs: string[] = [];
  const source = new YearSource({
    fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      requests.push({ url, init });
      const r = handler(url);
      if (r instanceof Error) throw r;
      return r;
    }) as typeof fetch,
    sleep: async (ms) => void waits.push(ms),
    log: (l) => logs.push(l),
    env: {},
    ...options,
  });
  return { source, requests, waits, logs };
}

describe("choosing where to read from", () => {
  it("reads the archive directly when its certificate verifies, and never touches the Web Archive", async () => {
    const h = harness((u) => ok(u));
    const got = await h.source.fetchYear(2019);
    expect(got).toEqual({ tex: TEX, via: "archive", url: "https://kskedlaya.org/putnam-archive/2019.tex" });
    expect(h.requests.map((r) => r.url)).toEqual(["https://kskedlaya.org/putnam-archive/2019.tex"]);
  });

  it("falls back to the Web Archive's copy when the certificate has expired, and skips the direct try for later years", async () => {
    const wayback = (u: string): string => `https://web.archive.org/web/20261209174331id_/${u.split("id_/")[1]}`;
    const h = harness((u) => (u.startsWith("https://kskedlaya.org") ? certError() : ok(wayback(u))));
    const first = await h.source.fetchYear(2019);
    const second = await h.source.fetchYear(2020);
    expect(first.via).toBe("web-archive");
    expect(first.url).toBe("https://web.archive.org/web/20261209174331id_/https://kskedlaya.org/putnam-archive/2019.tex");
    expect(second.via).toBe("web-archive");
    expect(h.requests.map((r) => r.url)).toEqual([
      "https://kskedlaya.org/putnam-archive/2019.tex",
      "https://web.archive.org/web/29991231000000id_/https://kskedlaya.org/putnam-archive/2019.tex",
      "https://web.archive.org/web/29991231000000id_/https://kskedlaya.org/putnam-archive/2020.tex",
    ]);
    expect(h.logs[0]).toContain("CERT_HAS_EXPIRED");
  });

  it("tries the archive again for the next year after a failure that is not a certificate problem", async () => {
    let direct = 0;
    const h = harness((u) => {
      if (u.startsWith("https://kskedlaya.org")) return ++direct === 1 ? new Response("gone", { status: 503 }) : ok(u);
      return ok(u);
    });
    expect((await h.source.fetchYear(2019)).via).toBe("web-archive");
    expect((await h.source.fetchYear(2020)).via).toBe("archive");
  });

  it("waits as the Web Archive asks after a rate-limit answer, then succeeds", async () => {
    let n = 0;
    const h = harness((u) => {
      if (u.startsWith("https://kskedlaya.org")) return certError();
      return ++n === 1 ? new Response("slow down", { status: 429, headers: { "retry-after": "7" } }) : ok(u);
    });
    expect((await h.source.fetchYear(2019)).via).toBe("web-archive");
    expect(h.waits[0]).toBe(7000);
  });

  it("rejects a Web Archive page that is not the TeX file and gives up after its attempts", async () => {
    const h = harness((u) => (u.startsWith("https://kskedlaya.org") ? certError() : ok(u, "<html>Temporarily Offline</html>")));
    await expect(h.source.fetchYear(2019)).rejects.toThrow(/could not read .*2019\.tex directly or from the Web Archive: the Web Archive answered with a page that is not the TeX file/);
    expect(h.requests.filter((r) => r.url.includes("web.archive.org"))).toHaveLength(5);
  });
});

describe("certificate checks", () => {
  it("refuses to run when the process was told to skip verification", () => {
    expect(() => new YearSource({ env: { NODE_TLS_REJECT_UNAUTHORIZED: "0" } })).toThrow(/certificate checks must stay on/);
  });

  it("sends requests with no option that could relax verification", async () => {
    const h = harness((u) => ok(u));
    await h.source.fetchYear(2019);
    expect(Object.keys(h.requests[0]!.init ?? {}).sort()).toEqual(["headers", "redirect", "signal"]);
  });

  it("recognises an expired certificate by its code, however deeply nested", () => {
    expect(isCertificateFailure(certError())).toBe(true);
    expect(isCertificateFailure(Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("x"), { code: "ECONNREFUSED" }) }))).toBe(false);
  });
});

describe("solutions are linked, never read", () => {
  it("only ever requests a year's statements file", async () => {
    const h = harness((u) => (u.startsWith("https://kskedlaya.org") ? certError() : ok(u)));
    for (let y = 1995; y <= 1998; y++) await h.source.fetchYear(y);
    expect(h.requests.map((r) => r.url).filter((u) => /s\.(tex|pdf)$/.test(u))).toEqual([]);
  });

  it("links the solutions PDF from 1995 and has none before", () => {
    expect(solutionUrl(1995)).toBe("https://kskedlaya.org/putnam-archive/1995s.pdf");
    expect(solutionUrl(2026)).toBe("https://kskedlaya.org/putnam-archive/2026s.pdf");
    expect(solutionUrl(1994)).toBeUndefined();
    expect(statementsUrl(2026)).toBe("https://kskedlaya.org/putnam-archive/2026.tex");
  });
});
