// One-off link check: opens every link in the committed content with a browser User-Agent and prints one line per
// URL (status, final address, note). It is run by hand on the day content is built or revised, not by `npm run check`:
// third-party sites change without any code change here, so a gate on them would fail for no bug of ours.
//
//   node scripts/check-links.ts > link-check.txt
//
// Only a 200 at a trusted address counts as opened. The AoPS Wiki and maa.org sit behind a Cloudflare challenge that answers scripts with 403 and a
// browser with the page, so those rows are BLOCKED, not passed: they stay unproven until a person opens them. A page whose certificate does not verify
// is CERT-<code>, never 200. Any other non-200 is a failure and exits 1.
import { execFile } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { parse } from "yaml";

const run = promisify(execFile);
const root = fileURLToPath(new URL("../content/", import.meta.url));
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

function collect(): string[] {
  const urls = new Set<string>();
  const add = (url: unknown) => {
    if (typeof url === "string" && url.startsWith("http")) urls.add(url);
  };
  for (const f of readdirSync(join(root, "problems")).filter((x) => x.endsWith(".yaml"))) {
    const doc = parse(readFileSync(join(root, "problems", f), "utf8")) as { problems: { where?: string; solutionUrl?: string; officialUrl?: string; archiveUrl?: string; solutionArchiveUrl?: string }[] };
    for (const p of doc.problems) for (const u of [p.where, p.solutionUrl, p.officialUrl, p.archiveUrl, p.solutionArchiveUrl]) add(u);
  }
  const tech = parse(readFileSync(join(root, "techniques.yaml"), "utf8")) as { techniques: { teach: { url: string }; example: { url: string }; sources: { url?: string }[] }[] };
  for (const t of tech.techniques) {
    add(t.teach.url);
    add(t.example.url);
    for (const s of t.sources) add(s.url);
  }
  const exams = parse(readFileSync(join(root, "exams.yaml"), "utf8")) as Record<string, unknown>;
  for (const v of JSON.stringify(exams).match(/https?:\/\/[^"]+/g) ?? []) add(v);
  return [...urls];
}

async function curl(url: string, insecure: boolean): Promise<{ code: string; final: string; exit: number }> {
  const args = ["-sL", "-m", "40", "-A", UA, "-o", "/dev/null", "-w", "%{http_code} %{url_effective}", ...(insecure ? ["-k"] : []), url];
  try {
    const { stdout } = await run("curl", args);
    const [code = "000", final = url] = stdout.split(" ");
    return { code, final, exit: 0 };
  } catch (e) {
    return { code: "000", final: url, exit: (e as { code?: number }).code ?? 1 };
  }
}

type Verdict = "OK" | "MOVED" | "CERT" | "BLOCKED" | "FAIL";

/**
 * OK: 200 at the committed address with a trusted certificate. MOVED: 200 after a redirect to another host, listed with its final address.
 * CERT: the page answers only with verification off. BLOCKED: AoPS and maa.org answer scripts 403 behind a challenge, so the script proves nothing there.
 * FAIL: anything else, including a 403 from any other host.
 */
async function check(url: string): Promise<{ verdict: Verdict; line: string }> {
  let r = await curl(url, false);
  // A timeout is retried once: the sites are third-party and a slow answer is not a missing page.
  if (r.exit === 28) r = await curl(url, false);
  const host = new URL(url).hostname;
  const finalHost = new URL(r.final).hostname;
  const sameHost = finalHost.replace(/^www2?\./, "") === host.replace(/^www2?\./, "");
  const blockedHost = host.endsWith("artofproblemsolving.com") || host.endsWith("maa.org");
  let verdict: Verdict;
  let note = "";
  if (r.exit === 60) {
    const unchecked = await curl(url, true);
    verdict = "CERT";
    note = `certificate not trusted; a browser shows a warning; with verification off the page answers ${unchecked.code}`;
    return { verdict, line: `CERT-${unchecked.code}\t${url}\t${unchecked.final}\t${note}` };
  }
  if (r.exit !== 0) {
    verdict = "FAIL";
    note = `curl exit ${r.exit}`;
  } else if (r.code === "403" && blockedHost) {
    verdict = "BLOCKED";
    note = "blocked to scripts; open it in a browser";
  } else if (r.code !== "200") verdict = "FAIL";
  else if (!sameHost) {
    verdict = "MOVED";
    note = "redirected to another host";
  } else verdict = "OK";
  if (r.final.split("#")[0] !== url.split("#")[0] && note === "") note = "redirected within the host";
  return { verdict, line: `${r.code}\t${url}\t${r.final}\t${note}` };
}

const list = collect();
const results: { verdict: Verdict; line: string }[] = [];
let next = 0;
async function worker(): Promise<void> {
  for (;;) {
    const i = next++;
    if (i >= list.length) return;
    results[i] = await check(list[i] as string);
  }
}
await Promise.all(Array.from({ length: 8 }, worker));
console.log(`# link check ${new Date().toISOString().slice(0, 10)}: ${list.length} distinct links in content, browser User-Agent`);
console.log("# status\turl\tfinal address\tnote");
for (const r of results) console.log(r.line);
const count = (v: Verdict): number => results.filter((r) => r.verdict === v).length;
console.log(`# opened by this script: ${count("OK")} at their own address, ${count("MOVED")} after a move to another host`);
console.log(`# not proven by this script: ${count("CERT")} with an untrusted certificate, ${count("BLOCKED")} blocked to scripts (open a sample in a browser)`);
console.log(`# failed: ${count("FAIL")}`);
process.exit(count("FAIL") === 0 ? 0 : 1);
