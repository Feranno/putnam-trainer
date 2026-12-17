import { z } from "zod";
import { CONTESTS, CONTEST_PROBLEMS, DAILY_XP_MAX, DAILY_XP_MIN, EXPERIENCES, HATS, MISS_TYPES, SOURCES, TRACKS } from "./rules.ts";

export const trackSchema = z.enum(TRACKS);
export const levelSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
  z.literal(6),
  z.literal(7),
  z.literal(8),
  z.literal(9),
]);
export const hatSchema = z.enum(HATS);
export const sourceSchema = z.enum(SOURCES);
export const missTypeSchema = z.enum(MISS_TYPES);

const id = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "ids are lowercase letters, digits and hyphens");

// ---------- content ----------

export const problemSchema = z
  .object({
    id,
    source: sourceSchema,
    label: z.string().min(1),
    where: z.string().min(1),
    kind: z.enum(["answer", "proof"]),
    answer: z.string().min(1).optional(),
    /** Other answers the contest also accepted for this problem (AMC 12B 2012 #12 accepted D and E). */
    alsoAccepted: z.array(z.string().min(1)).optional(),
    tracks: z.array(trackSchema).min(1),
    level: levelSchema,
    difficulty: z.number().min(1).max(10).optional(),
    rating: z.number().optional(),
    techniques: z.array(id).default([]),
    hints: z.tuple([z.string().min(1), z.string().min(1), z.string().min(1)]).optional(),
    solutionUrl: z.url().optional(),
    /** The official PDF of the paper, a second link beside `where` for Putnam 2018-2025. */
    officialUrl: z.url().optional(),
    /** A Web Archive copy of the `where` PDF and of the `solutionUrl` PDF, for when the archive host's certificate fails in a browser. */
    archiveUrl: z.url().optional(),
    solutionArchiveUrl: z.url().optional(),
    /** Po-Shen Loh's rating of the problem and the day it was read; the prior is placed inside the AoPS range by it. */
    loh: z.object({ rating: z.number(), read: z.iso.date() }).optional(),
    /** On an exam paper: never offered as practice, placement, a lesson or a quiz problem. */
    exam: z.boolean().optional(),
    /** Kept in the catalog for its saved work and ID but offered nowhere new, until a trusted link to its paper exists. */
    withheld: z.boolean().optional(),
    /** Practice that belongs to its technique's lessons and reviews and is never picked as the daily frontier or stretch. */
    ladderOnly: z.boolean().optional(),
  })
  // Strict, so a statement field is an error: the trainer links to a problem and never stores its text.
  .strict()
  .refine((p) => p.rating !== undefined || p.difficulty !== undefined, {
    message: "give a rating prior or an AoPS difficulty to derive it from",
  })
  .refine((p) => p.kind === "answer" || p.answer === undefined, {
    message: "a proof problem has no auto-check answer",
  });
export type ProblemInput = z.input<typeof problemSchema>;
export type ProblemDef = z.output<typeof problemSchema>;

export const problemFileSchema = z.object({
  source: sourceSchema,
  problems: z.array(problemSchema),
});

const linkSchema = z.object({ title: z.string().min(1), url: z.url() });

export const techniqueSchema = z.object({
  id,
  name: z.string().min(1),
  trigger: z.string().min(10),
  tracks: z.array(trackSchema).min(1),
  ladder: z.object({
    apply: z.array(id),
    choose: z.array(id),
    combine: z.array(id),
    hidden: z.array(id),
  }),
  /** Techniques to master first; the graph must have no cycle (checked on load). */
  prerequisites: z.array(id).default([]),
  /** The level this technique is taught at; it is ready once its node (first track, this level) is open. */
  level: levelSchema,
  /** A page that teaches the idea, and a page that works an example with it; both are links, never copied text. */
  teach: linkSchema,
  example: linkSchema,
  sources: z.array(z.object({ title: z.string().min(1), url: z.url().optional() })).default([]),
});
export type Technique = z.output<typeof techniqueSchema>;
export const techniqueFileSchema = z.object({ techniques: z.array(techniqueSchema) });

export const roadmapSchema = z.object({
  tracks: z.array(z.object({ id: trackSchema, name: z.string().min(1) })),
  levels: z.array(
    z.object({
      level: levelSchema,
      label: z.string().min(1),
      contest: z.string().min(1),
      difficulty: z.tuple([z.number(), z.number()]),
      threshold: z.number(),
    }),
  ),
  nodes: z.array(
    z.object({
      track: trackSchema,
      level: levelSchema,
      absent: z.boolean().optional(),
      title: z.string().min(1).optional(),
      focus: z.string().min(1).optional(),
    }),
  ),
  /** The placement packet: problems that sample the tracks and levels, in the order they are offered. */
  placement: z.array(id).default([]),
  /** What each of the first eight weeks is for. */
  weeks: z
    .array(
      z.object({
        week: z.number().int().min(1).max(8),
        theme: z.string().min(1),
        focus: z.array(trackSchema).default([]),
        goal: z.string().min(1),
        milestone: z.string().min(1).optional(),
      }),
    )
    .default([]),
});
export type Roadmap = z.output<typeof roadmapSchema>;

/** One exam paper: a past contest whose problems are kept out of practice and used for a hat's exam. */
export const examPaperSchema = z
  .object({
    id,
    hat: hatSchema,
    contest: z.enum(CONTESTS),
    /** Minutes of one sitting: 40 AMC 8, 75 AMC 12, 180 AIME, and 180 for each Putnam half. */
    minutes: z.number().int().positive(),
    problemIds: z.array(id).min(1),
  })
  .refine((p) => p.problemIds.length === CONTEST_PROBLEMS[p.contest], { message: "the paper has the wrong number of problems for its contest" });
export type ExamPaper = z.output<typeof examPaperSchema>;
export const examFileSchema = z.object({ papers: z.array(examPaperSchema) });

/**
 * Study references that no daily plan, ladder or placement uses: Prof. Omar's course by section and exercise number,
 * and the chapter-to-track map of AoPS Volume 2, which the starter route does not use. Links only, no copied text.
 */
export const referencesSchema = z.object({
  omar: z.object({
    title: z.string().min(1),
    url: z.url(),
    note: z.string().min(1),
    sections: z.array(
      z.object({
        section: z.number().int().min(1),
        title: z.string().min(1),
        page: z.number().int().min(1),
        exercisesPage: z.number().int().min(1),
        exercises: z.number().int().min(1),
        tracks: z.array(trackSchema).default([]),
        techniques: z.array(id).default([]),
      }),
    ),
  }),
  aops2: z.object({
    title: z.string().min(1),
    note: z.string().min(1),
    chapters: z.array(z.object({ chapter: z.number().int().min(0), track: z.union([trackSchema, z.literal("mixed")]), levels: z.tuple([levelSchema, levelSchema]) })),
  }),
});
export type References = z.output<typeof referencesSchema>;

export const settingsSchema = z.object({
  weeklyHours: z.number().min(1).max(40).optional(),
  /** "none": never solved contest problems, so no placement and every track starts at level 1. */
  experience: z.enum(EXPERIENCES).optional(),
  dailyXpGoal: z.number().int().min(DAILY_XP_MIN).max(DAILY_XP_MAX).optional(),
  trackFocus: z.array(trackSchema).optional(),
  sessionDay: z.number().int().min(0).max(6).optional(),
  startRatings: z.partialRecord(trackSchema, z.number()).optional(),
});
export type SettingsPatch = z.output<typeof settingsSchema>;

// ---------- events ----------

const at = z.iso.datetime({ offset: true });
const base = { id, at, v: z.literal(1) };
const attemptId = id;
const grade = z.number().min(0).max(10);

export const journalFieldsSchema = z.object({
  firstMove: z.string(),
  failedIdea: z.string(),
  keyLemma: z.string(),
  tool: z.string(),
  memoryTag: z.string(),
  explainIt: z.string(),
});

export const eventSchema = z.discriminatedUnion("type", [
  z.object({
    ...base,
    type: z.literal("attempt.started"),
    problemId: id,
    mode: z.enum(["learn", "placement", "session", "resolve", "review", "exam"]).default("learn"),
  }),
  z.object({ ...base, type: z.literal("attempt.paused"), attemptId }),
  z.object({ ...base, type: z.literal("attempt.resumed"), attemptId }),
  z.object({ ...base, type: z.literal("idea.marked"), attemptId }),
  z.object({
    ...base,
    type: z.literal("hint.revealed"),
    attemptId,
    level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  }),
  z.object({
    ...base,
    type: z.literal("attempt.finished"),
    attemptId,
    outcome: z.enum(["solved", "partial", "read-solution", "parked"]),
    minutes: z.number().min(0).optional(),
    selfGrade: grade.optional(),
    missType: missTypeSchema.optional(),
    stuckOn: z.string().optional(),
  }),
  z.object({ ...base, type: z.literal("journal.saved"), attemptId, ...journalFieldsSchema.shape }),
  z.object({
    ...base,
    type: z.literal("review.graded"),
    cardId: z.string().min(1),
    rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  }),
  z.object({
    ...base,
    type: z.literal("packet.started"),
    packetId: id,
    kind: z.enum(["placement", "session", "timed", "practice", "exam"]),
    problemIds: z.array(id).min(1),
    /** Exam packets only: the hat the exam is for and the paper taken. */
    hat: hatSchema.optional(),
    paperId: id.optional(),
  }),
  z.object({ ...base, type: z.literal("packet.finished"), packetId: id, minutes: z.number().min(0).optional(), skipped: z.array(id).max(50).optional() }),
  // A log written before the trainer went link-only may hold problems with their statement text; the text is dropped and the rest replays.
  z.object({ ...base, type: z.literal("problem.added"), problem: z.preprocess((v) => (v && typeof v === "object" && "statement" in v ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== "statement")) : v), problemSchema) }),
  z.object({
    ...base,
    type: z.literal("proof.reviewed"),
    attemptId,
    /** The proof.saved version that was reviewed. */
    version: z.number().int().min(1),
    grade: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(8), z.literal(9), z.literal(10)]),
    verdict: z.string(),
    firstGap: z.object({ quote: z.string(), why: z.string() }).optional(),
    missing: z.array(z.string()).optional(),
    model: z.string(),
    inputTokens: z.number().int().min(0).optional(),
    outputTokens: z.number().int().min(0).optional(),
  }),
  z.object({ ...base, type: z.literal("settings.changed"), settings: settingsSchema }),
]);
export type AttemptEvent = z.output<typeof eventSchema>;
export type EventType = AttemptEvent["type"];
export type EventOf<T extends EventType> = Extract<AttemptEvent, { type: T }>;

export const KNOWN_EVENT_TYPES: ReadonlySet<string> = new Set(
  eventSchema.options.map((o) => o.shape.type.value),
);

/** Any well-formed log line: later app versions may add event types this version ignores. */
export const envelopeSchema = z.object({ id, at, v: z.number().int().min(1), type: z.string().min(1) }).loose();
export type Envelope = z.output<typeof envelopeSchema>;

