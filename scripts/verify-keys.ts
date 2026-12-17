// Cross-check of every committed answer key (practice and exam papers) against readings that are not the source of the keys. The keys came from
// Po-Shen Loh's contest pages. Two independent readings are used:
//   scripts/answer-readings.json  the AoPS Wiki "Answer Key" page of each sitting (AMC 8, AMC 10A/B, AMC 12A/B, AIME I/II), read in a browser
//                                 because the wiki answers scripts with 403; sitting id -> list of answers in problem order;
//   Hugging Face datasets         AIME only, each a reading of its own: di-zhang-fdu/AIME_1983_2024, Maxwell-Jia/AIME_2024 and opencompass/AIME2025.
// Run by hand when content changes; it needs the network for the datasets and is not part of `npm run check`.
//
//   node scripts/verify-keys.ts > key-check.txt
//
// FLAWED lists a key a reading records as having no correct choice; a committed exam or practice key must not be one.
// Exit 0: every key is covered by at least one reading and no reading disagrees. Exit 1: some reading disagrees with a committed key, two
// readings disagree with each other (both are printed, neither is preferred), or a key is flawed. Exit 2: no mismatch, but some keys have no reading, so the check is incomplete.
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

/** problem id -> reading, per named source. */
const readings = new Map<string, Map<string, string>>();
const reading = (name: string): Map<string, string> => {
  let m = readings.get(name);
  if (!m) readings.set(name, (m = new Map()));
  return m;
};

const wiki = JSON.parse(readFileSync(fileURLToPath(new URL("./answer-readings.json", import.meta.url)), "utf8")) as Record<string, string[]>;
for (const [sitting, answers] of Object.entries(wiki)) answers.forEach((a, i) => reading("AoPS Wiki answer key").set(`${sitting}-${i + 1}`, a));

const hand = JSON.parse(readFileSync(fileURLToPath(new URL("./hand-readings.json", import.meta.url)), "utf8")) as Record<string, { answer: string }>;
for (const [id, h] of Object.entries(hand)) reading("worked from the statement").set(id, h.answer);

for (const r of await rows<{ Year: number; "Problem Number": number; Answer: string; Part: string }>("di-zhang-fdu/AIME_1983_2024", "default", "train")) {
  if (r.Year >= 2000) reading("AIME_1983_2024 dataset").set(`aime-${r.Year}-${r.Part.toLowerCase()}-${r["Problem Number"]}`, integer(r.Answer));
}
for (const r of await rows<{ ID: string; Answer: number }>("Maxwell-Jia/AIME_2024", "default", "train")) {
  const [year, part, n] = r.ID.split("-");
  reading("AIME_2024 dataset").set(`aime-${year}-${part?.toLowerCase()}-${n}`, integer(String(r.Answer)));
}
for (const part of ["I", "II"]) {
  (await rows<{ answer: string }>("opencompass/AIME2025", `AIME2025-${part}`, "test")).forEach((r, i) => reading("AIME2025 dataset").set(`aime-2025-${part.toLowerCase()}-${i + 1}`, integer(r.answer)));
}

const sittingOf = (id: string): string => id.replace(/-\d+$/, "");
const norm = (source: string, answer: string): string => (source === "aime" ? integer(answer) : answer.toUpperCase());
/** The wiki sometimes records that the contest accepted two choices ("D OR E (BOTH WERE ACCEPTED)") or none; every other reading is one answer. */
const accepted = (source: string, reading: string): string[] | undefined => {
  if (/NONE OF THE/i.test(reading)) return undefined;
  if (source !== "aime" && /\bOR\b/.test(reading)) return reading.toUpperCase().match(/\b[A-E]\b/g) ?? [];
  return [norm(source, reading)];
};

let keys = 0;
let covered = 0;
const mismatches: string[] = [];
const flawed: string[] = [];
const conflicts: string[] = [];
const uncovered: string[] = [];
const bySitting = new Map<string, { keys: number; read: number }>();
for (const f of readdirSync(root).filter((x) => x.endsWith(".yaml"))) {
  const doc = parse(readFileSync(join(root, f), "utf8")) as { problems: { id: string; source: string; kind: string; answer?: string; exam?: boolean }[] };
  for (const p of doc.problems.filter((x) => x.kind === "answer" && x.answer !== undefined)) {
    keys++;
    const committed = norm(p.source, p.answer ?? "");
    const got: [string, string][] = [];
    for (const [name, m] of readings) {
      const v = m.get(p.id);
      if (v !== undefined) got.push([name, norm(p.source, v)]);
    }
    const sit = bySitting.get(sittingOf(p.id)) ?? { keys: 0, read: 0 };
    sit.keys++;
    if (got.length > 0) sit.read++;
    bySitting.set(sittingOf(p.id), sit);
    if (got.length === 0) {
      uncovered.push(p.id);
      continue;
    }
    covered++;
    for (const [name, v] of got) {
      const ok = accepted(p.source, v);
      if (ok === undefined) flawed.push(`${p.id}${p.exam ? " (exam)" : ""}: committed ${committed}; ${name} says no choice was correct`);
      else if (!ok.includes(committed)) mismatches.push(`${p.id}${p.exam ? " (exam)" : ""}: committed ${committed}, ${name} ${v}`);
    }
    const singles = new Set(got.flatMap(([, v]) => (accepted(p.source, v)?.length === 1 ? accepted(p.source, v) ?? [] : [])));
    if (singles.size > 1) conflicts.push(`${p.id}: ${got.map(([n, v]) => `${n} ${v}`).join(", ")}`);
  }
}
console.log(`# keys: ${keys}; with at least one independent reading: ${covered}; without: ${uncovered.length}; mismatches: ${mismatches.length}; readings in conflict: ${conflicts.length}; flawed by the contest: ${flawed.length}`);
for (const [sitting, s] of [...bySitting].sort()) if (s.read < s.keys) console.log(`# ${sitting}: ${s.read} of ${s.keys} keys read`);
for (const m of mismatches) console.log(`MISMATCH ${m}`);
for (const f of flawed) console.log(`FLAWED ${f}`);
for (const c of conflicts) console.log(`CONFLICT ${c}`);
for (const u of uncovered) console.log(`UNCOVERED ${u}`);
process.exit(mismatches.length > 0 || conflicts.length > 0 || flawed.length > 0 ? 1 : uncovered.length > 0 ? 2 : 0);
