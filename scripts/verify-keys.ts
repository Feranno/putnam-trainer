// One-off cross-check of the committed AIME answer keys against three published datasets that are not the source of the keys
// (they came from Po-Shen Loh's contest pages): di-zhang-fdu/AIME_1983_2024, Maxwell-Jia/AIME_2024 and opencompass/AIME2025, read from the Hugging Face dataset
// server. Run by hand when content changes; it is not part of `npm run check` because it needs the network.
//
//   node scripts/verify-keys.ts > key-check.txt
//
// It exits 1 on any mismatch. The AMC keys are letters, and no free dataset reachable from a script lists AMC answers by contest, year and
// number, so the AMC keys are reported as unchecked here, not as confirmed.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const root = fileURLToPath(new URL("../content/problems/", import.meta.url));
const SERVER = "https://datasets-server.huggingface.co/rows";

async function rows<T>(dataset: string, config: string, split: string): Promise<T[]> {
  const out: T[] = [];
  for (let offset = 0; ; offset += 100) {
    let res = await fetch(`${SERVER}?dataset=${dataset}&config=${config}&split=${split}&offset=${offset}&length=100`);
    // The dataset server answers 429 when asked quickly; wait and ask again.
    for (let wait = 5; res.status === 429 && wait <= 80; wait *= 2) {
      await new Promise((done) => setTimeout(done, wait * 1000));
      res = await fetch(`${SERVER}?dataset=${dataset}&config=${config}&split=${split}&offset=${offset}&length=100`);
    }
    if (!res.ok) throw new Error(`${dataset}: HTTP ${res.status}`);
    const body = (await res.json()) as { rows: { row: T }[]; num_rows_total: number };
    out.push(...body.rows.map((r) => r.row));
    if (offset + 100 >= body.num_rows_total) return out;
  }
}

// The 2025 dataset writes some answers with a trailing unit, such as 336^\circ.
const integer = (text: string): string => String(Number.parseInt(text, 10));
const reference = new Map<string, string>();
for (const r of await rows<{ Year: number; "Problem Number": number; Answer: string; Part: string }>("di-zhang-fdu/AIME_1983_2024", "default", "train")) {
  if (r.Year >= 2000) reference.set(`aime-${r.Year}-${r.Part.toLowerCase()}-${r["Problem Number"]}`, integer(r.Answer));
}
for (const r of await rows<{ ID: string; Answer: number }>("Maxwell-Jia/AIME_2024", "default", "train")) {
  const [year, part, n] = r.ID.split("-");
  reference.set(`aime-${year}-${part?.toLowerCase()}-${n}`, integer(String(r.Answer)));
}
for (const part of ["I", "II"]) {
  (await rows<{ answer: string }>("opencompass/AIME2025", `AIME2025-${part}`, "test")).forEach((r, i) => reference.set(`aime-2025-${part.toLowerCase()}-${i + 1}`, integer(r.answer)));
}

let checked = 0;
let aime = 0;
let amc = 0;
const bad: string[] = [];
const missing: string[] = [];
for (const f of readdirSync(root).filter((x) => x.endsWith(".yaml"))) {
  const doc = parse(readFileSync(join(root, f), "utf8")) as { problems: { id: string; source: string; kind: string; answer?: string; exam?: boolean }[] };
  for (const p of doc.problems.filter((x) => x.kind === "answer" && x.answer !== undefined)) {
    if (p.source === "aime") {
      aime++;
      const ref = reference.get(p.id);
      if (ref === undefined) missing.push(p.id);
      else if (ref !== integer(p.answer ?? "")) bad.push(`${p.id}: committed ${p.answer}, reference ${ref}`);
      else checked++;
    } else if (p.source.startsWith("amc")) amc++;
  }
}
console.log(`# AIME keys: ${aime}; confirmed against the datasets: ${checked}; mismatches: ${bad.length}; not covered by either dataset: ${missing.length}`);
console.log(`# AMC keys: ${amc}; not checkable from a script, so unconfirmed`);
for (const b of bad) console.log(`MISMATCH ${b}`);
for (const m of missing) console.log(`UNCOVERED ${m}`);
process.exit(bad.length > 0 ? 1 : 0);
