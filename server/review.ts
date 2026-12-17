// Claude's review of one written proof, for POST /api/review. The key comes from the macOS Keychain or the environment and never leaves
// this process. Only the problem's public PDF, the proof text and the rubric are sent; the private statement cache is never read.
import Anthropic from "@anthropic-ai/sdk";
import { execFile } from "node:child_process";

export const REVIEW_MODEL = "claude-opus-5-5";
export const KEYCHAIN_ITEM = "putnam-trainer-anthropic";
const MAX_PDF = 30_000_000;

export const RUBRIC = `You grade a written proof the way a Putnam grader does, strictly, on exactly these grades:
10 complete and correct.
9 complete, with one small slip that does not affect the argument.
8 complete except a small gap that any competent reader could fill at once.
2 real progress toward a proof, but a real gap or an unproved central claim remains.
1 some relevant progress, nothing close to a proof.
0 nothing of value, or a wrong or irrelevant argument.
No other grade exists. Grade only the proof given against the problem in the attached PDF; never grade the problem's official solution and never reward length or confidence. A claim that is asserted but not proved is a gap. A proof of a different statement than the problem asks, or one that only checks examples, is at most 1.
Give a one or two sentence verdict. For any grade under 10 give firstGap: the exact words of the proof (quote) where it first fails or skips a step, and why that is a gap. List in missing[] each step the proof still needs. Use an empty missing list for a 10.`;

const SCHEMA = {
  type: "object",
  properties: {
    grade: { type: "integer", enum: [0, 1, 2, 8, 9, 10] },
    verdict: { type: "string" },
    firstGap: { type: "object", properties: { quote: { type: "string" }, why: { type: "string" } }, required: ["quote", "why"], additionalProperties: false },
    missing: { type: "array", items: { type: "string" } },
  },
  required: ["grade", "verdict", "missing"],
  additionalProperties: false,
} as const;

export interface ReviewRequest {
  problemId: string;
  label: string;
  /** The problem's public PDF links, tried in order (the original, then its Web Archive copy). */
  urls: string[];
  proof: string;
}
export interface ReviewResult {
  grade: 0 | 1 | 2 | 8 | 9 | 10;
  verdict: string;
  firstGap?: { quote: string; why: string };
  missing: string[];
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/** The key as the Keychain or the environment holds it, or undefined. Never logged and never sent to the page. */
export function lookupKey(env: NodeJS.ProcessEnv = process.env): Promise<string | undefined> {
  const fromEnv = env.ANTHROPIC_API_KEY?.trim();
  if (fromEnv) return Promise.resolve(fromEnv);
  return new Promise((resolve) => {
    if (process.platform !== "darwin") return resolve(undefined);
    execFile("/usr/bin/security", ["find-generic-password", "-s", KEYCHAIN_ITEM, "-w"], { timeout: 15_000 }, (err, out) => resolve(err ? undefined : out.trim() || undefined));
  });
}

const publicHost = (h: string): boolean => !(h === "localhost" || h.endsWith(".local") || /^[\d.]+$/.test(h) || h.includes(":"));

/** Fetches the first of the links that answers with a PDF: a certificate failure or other error moves on to the next. */
export async function fetchProblemPdf(urls: string[]): Promise<Buffer> {
  for (const raw of urls) {
    try {
      const u = new URL(raw);
      if (u.protocol !== "https:" || !publicHost(u.hostname)) continue;
      const r = await fetch(u, { signal: AbortSignal.timeout(30_000) });
      if (!r.ok) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > 0 && buf.length <= MAX_PDF && buf.subarray(0, 5).toString("latin1") === "%PDF-") return buf;
    } catch {
      // Try the next link.
    }
  }
  throw new Error("the problem's PDF could not be fetched");
}

export interface ReviewDeps {
  apiKey: string;
  /** Replaced only by tests, to point at a stand-in for the Anthropic endpoint. */
  baseURL?: string;
  pdf: Buffer;
}

export async function reviewProof(req: ReviewRequest, { apiKey, baseURL, pdf }: ReviewDeps): Promise<ReviewResult> {
  const client = new Anthropic({ apiKey, ...(baseURL ? { baseURL } : {}), maxRetries: 1, timeout: 600_000 });
  const res = await client.beta.messages.create({
    model: REVIEW_MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    thinking: { type: "adaptive" },
    output_config: { effort: "high", format: { type: "json_schema", schema: SCHEMA } },
    system: RUBRIC,
    messages: [
      {
        role: "user",
        content: [
          { type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf.toString("base64") } },
          { type: "text", text: `The attached PDF holds the problem. Grade the proof of this problem: ${req.label}.\n\n<proof>\n${req.proof}\n</proof>` },
        ],
      },
    ],
  } as never);
  const msg = res as unknown as { stop_reason: string; content: { type: string; text?: string }[]; model?: string; usage?: { input_tokens?: number; output_tokens?: number } };
  if (msg.stop_reason === "refusal") throw new Error("Claude declined to review this proof");
  if (msg.stop_reason === "max_tokens") throw new Error("the review was cut off before it finished");
  const text = msg.content.find((b) => b.type === "text")?.text ?? "";
  let j: Partial<ReviewResult>;
  try {
    j = JSON.parse(text) as Partial<ReviewResult>;
  } catch {
    throw new Error("the review was not readable");
  }
  if (![0, 1, 2, 8, 9, 10].includes(j.grade as number) || typeof j.verdict !== "string") throw new Error("the review gave no valid grade");
  return {
    grade: j.grade as ReviewResult["grade"],
    verdict: j.verdict,
    ...(j.firstGap && typeof j.firstGap.quote === "string" && typeof j.firstGap.why === "string" ? { firstGap: { quote: j.firstGap.quote, why: j.firstGap.why } } : {}),
    missing: Array.isArray(j.missing) ? j.missing.filter((x): x is string => typeof x === "string") : [],
    model: msg.model ?? REVIEW_MODEL,
    inputTokens: msg.usage?.input_tokens ?? 0,
    outputTokens: msg.usage?.output_tokens ?? 0,
  };
}
