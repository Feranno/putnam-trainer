// One-off link check: opens every link in the committed content with a browser User-Agent and prints one line per
// URL (status, final address, note). It is run by hand on the day content is built or revised, not by `npm run check`:
// third-party sites change without any code change here, so a gate on them would fail for no bug of ours.
//
//   node scripts/check-links.ts > link-check.txt
//
// The AoPS Wiki sits behind a Cloudflare challenge that answers scripts with 403 and a browser with the page, so those
// lines are reported as "blocked to scripts" and must be opened in a browser instead. Kedlaya's archive has an expired
// certificate: the check reports it, then reads the page anyway so a missing file still shows.
import { execFile } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { parse } from "yaml";

const run = promisify(execFile);
const root = fileURLToPath(new URL("../content/", import.meta.url));
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

function collect(): Map<string, string[]> {
  const urls = new Map<string, string[]>();
  const add = (url: unknown, from: string) => {
    if (typeof url !== "string" || !url.startsWith("http")) return;
    urls.set(url, [...(urls.get(url) ?? []), from]);
  };
  for (const f of readdirSync(join(root, "problems")).filter((x) => x.endsWith(".yaml"))) {
    const doc = parse(readFileSync(join(root, "problems", f), "utf8")) as { problems: { id: string; where?: string; solutionUrl?: string; officialUrl?: string }[] };
    for (const p of doc.problems) for (const u of [p.where, p.solutionUrl, p.officialUrl]) add(u, p.id);
  }
  const tech = parse(readFileSync(join(root, "techniques.yaml"), "utf8")) as { techniques: { id: string; teach: { url: string }; example: { url: string }; sources: { url?: string }[] }[] };
  for (const t of tech.techniques) {
    add(t.teach.url, `${t.id} teach`);
    add(t.example.url, `${t.id} example`);
    for (const s of t.sources) add(s.url, `${t.id} source`);
  }
  return urls;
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

async function check(url: string): Promise<string> {
  let r = await curl(url, false);
  let note = "";
  if (r.exit === 60) {
    note = "certificate not trusted by a browser; ";
    r = await curl(url, true);
  } else if (r.exit !== 0) note = `curl exit ${r.exit}; `;
  if (r.code === "403" && new URL(url).hostname.endsWith("artofproblemsolving.com")) note += "blocked to scripts, open in a browser; ";
  if (r.code === "403" && new URL(url).hostname.endsWith("maa.org")) note += "blocked to scripts, open in a browser; ";
  return `${r.code}\t${url}\t${note.trim()}`;
}

const all = collect();
const list = [...all.keys()];
const out: string[] = [];
let next = 0;
async function worker(): Promise<void> {
  for (;;) {
    const i = next++;
    if (i >= list.length) return;
    out[i] = await check(list[i] as string);
  }
}
await Promise.all(Array.from({ length: 8 }, worker));
console.log(`# link check ${new Date().toISOString().slice(0, 10)}: ${list.length} distinct links, browser User-Agent`);
console.log("# status\turl\tnote");
for (const line of out) console.log(line);
const counts = new Map<string, number>();
for (const line of out) counts.set(line.slice(0, 3), (counts.get(line.slice(0, 3)) ?? 0) + 1);
console.log(`# totals: ${[...counts].sort().map(([c, n]) => `${c} x${n}`).join(", ")}`);
