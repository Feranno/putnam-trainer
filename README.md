# Putnam trainer: the kernel

A local training engine for working up from AMC and AIME to Putnam problems. This repository holds the engine and a
bare debug page; screens come from a separate design plan.

## How it works

Two inputs, everything else derived:

- **Content** (`content/`, YAML, versioned): `roadmap.yaml` (36 track-by-level nodes, four absent), `techniques.yaml`
  (30 technique cards), `problems/<source>.yaml` (one file per source). Validated with zod on load.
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

## Calls the spec left open

- A new track starts at rating 1300 (an AIME-level start; lower starts leave no level-1 problem in the 55-75% band).
  `settings.changed` with `startRatings` overrides it for a track that has no attempts yet.
- Outcomes: `solved`, `partial` (half the score of a solve at the same hint depth), `read-solution`, `parked`
  (no rating change; returns after 7 days).
- A re-solve is due 14 days after any finish that was not a clean solve; any later attempt on the problem answers it.
- Placement: the highest level at which a placement problem scored 0.6 or more becomes that track's start node.
- The week-8 then-versus-now milestone needs six week-1 problems re-solved with a first-idea time on both attempts.
- Level windows for a problem's rating prior: L1 1075-1300, L2 1300-1600, L3 1600-1825, L4 1825-2000, L5 2000-2150, L6 2150-2300.
- Statements are optional and never stored for Putnam problems; the private statement cache belongs to the import part.
- The page uses the file server by default; if it is down the page shows an error and keeps trying the file, never switching progress to another store. The browser store is opt-in (`?store=browser` or `VITE_PROGRESS_STORE=browser`).
- Only the roadmap, techniques and `content/problems/*.yaml` are bundled; `content/private/` is never built into the page.
