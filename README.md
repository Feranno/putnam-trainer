# Putnam trainer: the kernel

A local training engine for working up from AMC and AIME to Putnam problems. This repository holds the engine and a
bare debug page; screens come from a separate design plan.

## How it works

Two inputs, everything else derived:

- **Content** (`content/`, YAML, versioned): `roadmap.yaml` (36 track-by-level nodes, four absent, a 12-problem
  `placement` set and the eight `weeks`), `techniques.yaml` (30 technique cards with `prerequisites`, one worked
  `example` and a four-rung `ladder`), `problems/<source>.yaml` (one file per source: `own` practice, `amc12`, `aime`,
  and `putnam`, a label and link for each archived problem with hints on the slot 1-2 problems of 2016-2025).
  Validated with zod on load, including unknown or cyclic prerequisites and unknown placement problems.
- **Attempt log** (`attempts.jsonl`, one JSON event per line, append-only, never in this repo).

`replay(events, content) -> State` and `plan(State, today, settings) -> TodayPlan` are pure functions in `src/`.
Changing a scoring rule rescores the whole history on the next load.

```
src/rules.ts       constants: priors, K tiers, thresholds, bands, hint timing
src/schema.ts      zod schemas for content and events
src/content.ts     loadContent(files) with cross-checks
src/log.ts         parseJsonl: bad lines skipped and reported, unknown event types ignored
src/replay.ts      replay(): ratings, nodes, proof gate, placement, recall cards, queues, tricks, milestones
src/plan.ts        plan(): recall, frontier, stretch, rewrite, re-solve, parked, session
src/storage/       FileStore (local server client), IdbStore (IndexedDB) with JSONL import
server/server.ts   ~150-line Node server (the spec said ~100; it also fsyncs, recovers a torn last line and backs up on start): GET/POST /api/events
```

## Run

```
npm install
npm run server      # appends to ~/Documents/Putnam Trainer/attempts.jsonl (PUTNAM_DATA_DIR; PORT, default 5179)
npm run dev         # debug page; proxies /api to the server. To use another port, start both with the same PORT=... value
npm run check       # typecheck and all tests
```

The server listens on 127.0.0.1 only, accepts POST only as `application/x-ndjson` from a loopback Host (so a foreign web
page cannot write), appends and fsyncs, skips events whose id is already stored, copies the log to
`backups/attempts-YYYY-MM-DD.jsonl` when it starts and before each day's first write, and again after a write if that day has no copy yet
(so a first day with one save is covered), and keeps the newest 30.

File mode never switches to another store. If the server is down the page shows an error and nothing is imported or exported;
start the server and reload. Use `?store=browser` (or `VITE_PROGRESS_STORE=browser`) to choose the IndexedDB store on purpose.

## Event types

`attempt.started`, `attempt.paused`, `attempt.resumed`, `idea.marked`, `hint.revealed`, `attempt.finished`,
`journal.saved`, `review.graded` (a recall-card grade, 1-4), `packet.started` (kinds: placement, session, timed,
practice), `packet.finished`, `problem.added`, `settings.changed`. Every event is `{id, at, v: 1, type, ...}` with `at`
an ISO time carrying its UTC offset; its date part is the writer's local day. Well-formed events of other types are
ignored, not reported.

## Content sources

AMC 12 and AIME problems are linked to the Art of Problem Solving wiki with their official answer; Putnam problems
are linked to the Kedlaya archive. No contest statement is stored. Original `own` problems (free practice written
for the techniques, and level 3 analysis and linear algebra bridge problems) carry their own statements, answers
and hints. Worked examples and technique notes cite free sources only.

## Calls the spec left open

- A new track starts at rating 1300 (an AIME-level start; lower starts leave no level-1 problem in the 55-75% band).
  `settings.changed` with `startRatings` overrides it for a track that has no attempts yet.
- Outcomes: `solved`, `partial` (half the score of a solve at the same hint depth; for a written proof the score is the self-grade divided by 10, whatever the outcome), `read-solution` (always 0.1), `parked`
  (no rating change; returns after 7 days).
- A re-solve is due 14 days after any finish that was not a clean solve; any later attempt on the problem answers it.
- Placement: the highest level at which a placement problem was completed as a solve (finished as solved, and for a proof graded 6 or more) scoring 0.6 or more becomes that track's start node. A partial result is recorded but sets no node.
- The week-8 then-versus-now milestone needs six week-1 problems successfully re-solved from week 8 on with a first-idea time on both attempts.
- Level windows for a problem's rating prior: L1 1075-1300, L2 1300-1600, L3 1600-1825, L4 1825-2000, L5 2000-2150, L6 2150-2300.
- Statements are optional and never stored for Putnam problems; the private statement cache belongs to the import part.
- A written proof without a self-grade earns no rating or solve credit and is reported, but its re-solve and miss follow-ups still happen.
- Analysis and linear algebra have only level 3 practice (no contest source below it). When placement finishes, their rating rises to the middle of their start level's window (1712.5 at level 3) if it is lower, so the free level 3 problems are in the frontier band.
- From week 8 the weekly session waits until the proof gate is open (four proofs graded 8 or more) and the plan says how many are missing; a session already started is resumed regardless.
- On a stretch day a fitting rewrite of a weak graded proof takes the slot first; otherwise an in-band stretch problem that does not fit the minutes remaining after the work already scheduled that day is still listed, marked `optional` and outside the budget, so the required plan is unchanged and the learner chooses whether to take the extra time.
- Once a Putnam problem is unlocked, none of the unlocked ones falls in the stretch (35-50%) or frontier (55-75%) band for any track that unlocked it, and none has been tried, the plan adds one optional `putnam-intro` item for the easiest unlocked Putnam problem that has hints (untimed, hints allowed, outside the day's minutes); with no hinted candidate nothing is offered, and its reason says harder than usual below 35%, easier above 75%, otherwise outside the bands.
- The weekly session is one recorded packet of six problems from one old Putnam half. The plan keeps the session listed, in any week or weekday, until its packet is finished: it lists the problems with no finished session-mode attempt begun inside the session (learn-mode and placement attempts of the same problem do not count), and a finish action once all six are done; a packet id or finish is recorded once.
- The page uses the file server by default; if it is down the page shows an error and keeps trying the file, never switching progress to another store. The browser store is opt-in (`?store=browser` or `VITE_PROGRESS_STORE=browser`).
- Only the roadmap, techniques and `content/problems/*.yaml` are bundled; `content/private/` is never built into the page.
