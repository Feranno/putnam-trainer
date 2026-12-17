import { z } from "zod";
import { decodeLine } from "../log.ts";
import type { journalFieldsSchema } from "../schema.ts";

// The kernel's log parser ignores event types it does not know, so replayed State cannot hold a proof draft or a LaTeX
// drill. These two types are read here, from the same log text, and the kernel never sees them.

const id = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);
const at = z.iso.datetime({ offset: true });

export const proofSavedSchema = z.object({ v: z.literal(1), id, at, type: z.literal("proof.saved"), attemptId: id, version: z.number().int().min(1), markdown: z.string() });
export const latexDrilledSchema = z.object({ v: z.literal(1), id, at, type: z.literal("latex.drilled"), drillId: id, correct: z.boolean(), diagnostic: z.boolean().optional(), example: z.boolean().optional() });
export type JournalFields = z.output<typeof journalFieldsSchema>;
export type ProofSaved = z.output<typeof proofSavedSchema>;
export type LatexDrilled = z.output<typeof latexDrilledSchema>;

export interface Extras {
  /** Saved drafts by attempt, oldest version first. */
  drafts: Record<string, ProofSaved[]>;
  drills: LatexDrilled[];
  /** The latest journal entry with any text saved for each attempt; the kernel keeps only when the first save happened. */
  journals: Record<string, JournalFields>;
}

export function readExtras(text: string): Extras {
  // A null-prototype dictionary: an attempt id such as "constructor" must not reach an inherited value.
  const out: Extras = { drafts: Object.create(null) as Record<string, ProofSaved[]>, drills: [], journals: Object.create(null) as Record<string, JournalFields> };
  const seen = new Set<string>();
  for (const raw of text.split("\n")) {
    if (raw.trim() === "") continue;
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      continue;
    }
    const type = (json as { type?: unknown } | null)?.type;
    if (type === "proof.saved") {
      const r = proofSavedSchema.safeParse(json);
      if (!r.success || seen.has(r.data.id)) continue;
      seen.add(r.data.id);
      (out.drafts[r.data.attemptId] ??= []).push(r.data);
    } else if (type === "journal.saved") {
      // Only a line the kernel's own parser accepts counts, and a blank save never hides the entry a later save completes.
      const d = decodeLine(raw);
      if (d.kind !== "event" || d.event.type !== "journal.saved" || seen.has(d.event.id)) continue;
      seen.add(d.event.id);
      const { firstMove, failedIdea, keyLemma, tool, memoryTag, explainIt } = d.event;
      const fields = { firstMove, failedIdea, keyLemma, tool, memoryTag, explainIt };
      if (Object.values(fields).some((v) => v.trim() !== "")) out.journals[d.event.attemptId] = fields;
    } else if (type === "latex.drilled") {
      const r = latexDrilledSchema.safeParse(json);
      if (!r.success || seen.has(r.data.id)) continue;
      seen.add(r.data.id);
      out.drills.push(r.data);
    }
  }
  for (const list of Object.values(out.drafts)) list.sort((a, b) => a.version - b.version);
  return out;
}
