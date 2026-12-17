import { describe, expect, it } from "vitest";
import { RateLimited, YearSource, approvedUrl, isCertificateFailure, retryAfterMs, solutionUrl, statementsUrl, type SourceOptions } from "../../src/statements/source.ts";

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
    const snapshot = (u: string): string => `https://web.archive.org/web/20261209174331id_/${u.split("id_/")[1]}`;
    const redirect = (to: string): Response => new Response(null, { status: 302, headers: { location: to } });
    const h = harness((u) => {
      if (u.startsWith("https://kskedlaya.org")) return certError();
      return u.includes("/29991231000000id_/") ? redirect(snapshot(u)) : ok(u);
    });
    const first = await h.source.fetchYear(2019);
    const second = await h.source.fetchYear(2020);
    expect(first.via).toBe("web-archive");
    expect(first.url).toBe("https://web.archive.org/web/20261209174331id_/https://kskedlaya.org/putnam-archive/2019.tex");
    expect(second.via).toBe("web-archive");
    expect(h.requests.map((r) => r.url)).toEqual([
      "https://kskedlaya.org/putnam-archive/2019.tex",
      "https://web.archive.org/web/29991231000000id_/https://kskedlaya.org/putnam-archive/2019.tex",
      "https://web.archive.org/web/20261209174331id_/https://kskedlaya.org/putnam-archive/2019.tex",
      "https://web.archive.org/web/29991231000000id_/https://kskedlaya.org/putnam-archive/2020.tex",
      "https://web.archive.org/web/20261209174331id_/https://kskedlaya.org/putnam-archive/2020.tex",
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

describe("redirects and rate limits", () => {
  const redirect = (to: string): Response => new Response(null, { status: 302, headers: { location: to } });
  const direct = "https://kskedlaya.org/putnam-archive/2019.tex";

  // Task words: "never copy solutions, only link them" - a redirect must not lead a read to the solutions file.
  it.each([
    ["the solutions file", "https://kskedlaya.org/putnam-archive/2019s.pdf"],
    ["another year", "https://kskedlaya.org/putnam-archive/2018.tex"],
    ["plain http", "http://kskedlaya.org/putnam-archive/2019.tex"],
    ["another host", "https://example.com/putnam-archive/2019.tex"],
  ])("refuses a redirect to %s, requests nothing there and reads the Web Archive copy instead", async (_name, to) => {
    const h = harness((u) => (u === direct ? redirect(to) : ok(u)));
    expect((await h.source.fetchYear(2019)).via).toBe("web-archive");
    expect(h.requests.map((r) => r.url)).not.toContain(to);
    expect(h.logs[0]).toMatch(/refusing .*only the 2019 statements file is read/);
  });

  it("follows a redirect to the same statements file by hand, never letting fetch follow one", async () => {
    const h2 = harness((u) => (u === direct ? redirect("https://www.kskedlaya.org/putnam-archive/2019.tex") : ok(u)));
    expect((await h2.source.fetchYear(2019)).via).toBe("archive");
    expect(h2.requests.every((r) => r.init?.redirect === "manual")).toBe(true);
  });

  it("records the address that answered and where it is, whatever address was asked first", async () => {
    const snapshot = "https://web.archive.org/web/20261209174331id_/https://kskedlaya.org/putnam-archive/2019.tex";
    const h = harness((u) => (u === direct ? redirect(snapshot) : ok(u)));
    expect(await h.source.fetchYear(2019)).toEqual({ tex: TEX, via: "web-archive", url: snapshot });
    const h2 = harness((u) => (u.startsWith("https://kskedlaya.org") ? certError() : ok(u)));
    expect(await h2.source.fetchYear(2019)).toMatchObject({ via: "web-archive", url: "https://web.archive.org/web/29991231000000id_/https://kskedlaya.org/putnam-archive/2019.tex" });
  });

  it("approves only the statements file of the given year", () => {
    expect(approvedUrl(direct, 2019)).toBe(true);
    expect(approvedUrl(direct, 2020)).toBe(false);
    expect(approvedUrl("https://web.archive.org/web/20261209174331id_/https://kskedlaya.org/putnam-archive/2019.tex", 2019)).toBe(true);
    expect(approvedUrl("https://web.archive.org/web/20261209174331/https://kskedlaya.org/putnam-archive/2019.tex", 2019)).toBe(false);
  });

  it("reads Retry-After as seconds or as an HTTP date", () => {
    expect(retryAfterMs("7")).toBe(7000);
    expect(retryAfterMs("Wed, 16 Dec 2026 00:01:00 GMT", Date.parse("Wed, 16 Dec 2026 00:00:00 GMT"))).toBe(60_000);
    expect(retryAfterMs("soon")).toBeUndefined();
    expect(retryAfterMs(null)).toBeUndefined();
  });

  it("stops with RateLimited, without retrying, when the Web Archive asks for more than five minutes", async () => {
    const h = harness((u) => (u.startsWith("https://kskedlaya.org") ? certError() : new Response("no", { status: 429, headers: { "retry-after": "3600" } })));
    await expect(h.source.fetchYear(2019)).rejects.toBeInstanceOf(RateLimited);
    expect(h.requests.filter((r) => r.url.includes("web.archive.org"))).toHaveLength(1);
  });

  it("still raises RateLimited when a transport failure ends the retries after a 429", async () => {
    let n = 0;
    const h = harness((u) => {
      if (u.startsWith("https://kskedlaya.org")) return certError();
      return ++n === 1 ? new Response("no", { status: 429, headers: { "retry-after": "1" } }) : new Error("socket hang up");
    });
    await expect(h.source.fetchYear(2019)).rejects.toBeInstanceOf(RateLimited);
  });

  it("raises RateLimited, not a plain failure, when every attempt was a 429", async () => {
    const h = harness((u) => (u.startsWith("https://kskedlaya.org") ? certError() : new Response("no", { status: 429 })));
    await expect(h.source.fetchYear(2019)).rejects.toBeInstanceOf(RateLimited);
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
