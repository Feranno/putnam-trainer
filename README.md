# Putnam trainer: the kernel

A local training engine for working up from AMC and AIME to Putnam problems, and the screens that sit on it: a Preact
app themed as the Konoha Field Manual, where four scenes are unlocked by milestones the engine already computes.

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
src/plan.ts        plan(): recall, quiz, prerequisite gaps, technique reviews, one lesson, frontier, stretch, rewrite, re-solve, parked, session
src/graph.ts       prerequisite depths; hasGraph(): whether the content has any prerequisite edge
src/skills.ts      State.skills: status, memory (technique recall card), implicit credit, placement mastery
src/placement.ts   placementReport() and nextPlacementProblem(): placement over the graph
src/quiz.ts        quizStatus() and buildQuiz(): a quiz after each 150 XP
src/xp.ts          xpOf(): per-week XP, a pure function of the state
src/ui/            the screens (Preact + signals): model.ts is the data loop, stages.ts the four scenes, screens/ one file per screen
src/main.tsx       entry point
src/storage/       FileStore (local server client), IdbStore (IndexedDB) with JSONL import
server/server.ts   ~150-line Node server (the spec said ~100; it also fsyncs, recovers a torn last line and backs up on start): GET/POST /api/events
```

## Run

```
npm install
npm run server      # appends to ~/Documents/Putnam Trainer/attempts.jsonl (PUTNAM_DATA_DIR; PORT, default 5179)
npm run dev         # the app; proxies /api to the server. To use another port, start both with the same PORT=... value
npm run check       # typecheck and all tests
```

The server listens on 127.0.0.1 only, accepts POST only as `application/x-ndjson` from a loopback Host (so a foreign web
page cannot write), appends and fsyncs, skips events whose id is already stored, copies the log to
`backups/attempts-YYYY-MM-DD.jsonl` when it starts and before each day's first write, and again after a write if that day has no copy yet
(so a first day with one save is covered), and keeps the newest 30.

File mode never switches to another store. If the server is down the page shows an error and nothing is imported or exported;
start the server; the page retries on its own. Use `?store=browser` (or `VITE_PROGRESS_STORE=browser`) to choose the IndexedDB store on purpose.

## Screens

Hash routes: `#/today`, `#/problem/:attemptId`, `#/journal/:attemptId`, `#/lesson/:techniqueId`, `#/graph`, `#/map`,
`#/tricks`, `#/review`, `#/quiz/:packetId`, `#/session/:packetId`, `#/latex`, `#/progress`, `#/stages`, `#/settings`.
Press `g` then a letter to jump between them. Every action builds an event, replays it at once and sends it to the
server. The event is written to a browser outbox (one per store kind) before anything is sent, so it survives a closed
tab or a restart; sends are in order, only acknowledged ids leave the outbox, and it is retried every 5 seconds, when the
browser comes back online and when the tab is shown again. The file server refuses bodies over 1 MB, so sends to it go in batches under 900 KB; a single proof version larger than that is not saved, is never shown as saved, and its text stays editable in the proof editor on this device. Any other entry that large, such as a journal or a finish line, is refused before anything is written: its form stays open with the text so it can be shortened. The browser store has no such limit. A "Not saved yet" bar shows while anything waits, and lines of
the log that cannot be read are listed in a bar without changing the file. Screen preferences (theme, clock, problem
layout, scene, quiz minutes) stay in `localStorage`, as do unsent proof drafts. After `npm run build` the server also
serves `dist/` (`npm run server`). `npm run login-agent -- print|check|status` shows or lints a macOS launch agent that
starts the server at login; `install` and `uninstall` exist but installing is a separate step that needs the owner's
consent and is not done here.

Stages are derived from the replayed state only, with no currency, streak or ranking:

| Scene | Opens when |
| --- | --- |
| Team 7 bell test | always (level 1, Genin) |
| Chūnin Exams | the four-proof gate is open |
| Valley of the End | a level-4 node is unlocked or passed |
| Hokage Rock | a level-6 node is passed |

The screens also read two event types the engine ignores: `proof.saved` (a typed proof version) and `latex.drilled`
(one LaTeX drill attempt; two correct in a row is mastery).

## Event types

`attempt.started`, `attempt.paused`, `attempt.resumed`, `idea.marked`, `hint.revealed`, `attempt.finished`,
`journal.saved`, `review.graded` (a recall-card grade, 1-4), `packet.started` (kinds: placement, session, timed,
practice), `packet.finished`, `problem.added`, `settings.changed`, plus the screens' `proof.saved` and `latex.drilled`. Every event is `{id, at, v: 1, type, ...}` with `at`
an ISO time carrying its UTC offset; its date part is the writer's local day. Well-formed events of other types are
ignored, not reported.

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

## Technique graph (PUT-5 K1-K6)

- `techniques.yaml` entries take `prerequisites: [ids]` (default none) and an optional `example: {problem, solution}`. Load fails on an unknown id, a self-reference or a cycle.
- `State.skills[id]` is `locked | ready | learning | mastered`. Two successful attempts in a row on problems using a technique master it once its prerequisites are mastered. Mastery creates the technique's recall card (first asked tomorrow). An attempt reviews that card (score 0.8+ Good, 0.6+ Hard, else Again) and credits each prerequisite `score x 0.5^depth`; a prerequisite card due within 7 days of a successful use at depth 1 is pushed to day 7.
- The planner orders recall, quiz, prerequisite gap (the weakest prerequisite after a knowledge miss), technique reviews (5 at most, 15 minutes, mixed across tracks), one lesson (a technique with `ladder.apply` problems, not a sibling of one taught that day), then the existing items. Frontier and stretch problems never use a locked technique. New kinds: `lesson`, `skill-review`, `quiz`; frontier and stretch items may carry an `alternate`.
- Placement: a solved placement problem masters its techniques and their prerequisites (first review after 7 and 14 days). After a miss, `nextPlacementProblem` picks a problem from the nearest unmastered prerequisite; attempts on it in placement mode count.
- Quiz: packets whose id starts with `quiz-` and kind `timed`. Due after 150 XP since the last quiz started. Missed, hinted or unfinished problems return their techniques as a review the next day.
- `xpOf(state)`: problem attempts earn working minutes (at most 1.5x planned) at half on finish and half when the journal is saved; lessons, reviews and quizzes earn minutes x score; a flashcard earns rating/4 of a minute. Goal is weeklyHours x 60.
- Until the content has at least one prerequisite edge (PUT-4), technique cards, lessons, reviews and quizzes stay out of the plan so today's plans are unchanged; mastery is still tracked.
