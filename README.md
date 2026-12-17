# Putnam trainer: the kernel

A local training engine for working up from AMC and AIME to Putnam problems, and the screens that sit on it: a Preact
app themed as the Konoha Field Manual, where four scenes are unlocked by milestones the engine already computes.

## How it works

Two inputs, everything else derived:

- **Content** (`content/`, YAML, versioned): `roadmap.yaml` (nine AoPS levels, 46 track-by-level nodes, eight absent, a 12-problem
  `placement` set and the eight `weeks`), `techniques.yaml` (42 technique cards with `prerequisites`, a `teach` link, an `example` link
  and a four-rung `ladder`), `exams.yaml` (eleven exam papers) and `problems/<source>.yaml` (one file per source: `amc8`, `amc10`, `amc12`, `aime`,
  `putnam`, and the handouts `lerma`, `loh26`, `loh12`, `axler`, `zhao` and `chen`). A problem is a label, a link to its page, an answer key or a proof kind, three
  original hints and a rating; it carries no statement.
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
src/plan.ts        plan(): recall, quiz, prerequisite gaps, technique reviews, one lesson, frontier, stretch, rewrite, re-solve, parked, session
src/graph.ts       prerequisite depths; hasGraph(): whether the content has any prerequisite edge
src/skills.ts      State.skills: status, memory (technique recall card), implicit credit, placement mastery
src/placement.ts   placementReport() and nextPlacementProblem(): placement over the graph
src/quiz.ts        quizStatus() and buildQuiz(): a quiz after each 150 XP
src/xp.ts          xpOf(): per-week XP, a pure function of the state
src/ui/            the screens (Preact + signals): model.ts is the data loop, stages.ts the four scenes, screens/ one file per screen
src/main.tsx       entry point
src/statements/    private Putnam statement import: tex.ts (TeX to Markdown), markdown.ts (KaTeX rendering), source.ts, importer.ts, cache.ts, panel.ts
scripts/           import-statements.ts: the importer's command line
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
| Valley of the End | a level-7 node is unlocked or passed |
| Hokage Rock | a level-9 node is passed |

The screens also read two event types the engine ignores: `proof.saved` (a typed proof version) and `latex.drilled`
(one LaTeX drill attempt; two correct in a row is mastery).

## Claude review of written proofs

Finishing a written proof asks the local server for a review by Claude (`claude-opus-5-5`, adaptive thinking, effort high), which the page saves as a `proof.reviewed` event and shows on the attempt and journal screens. The counted grade is the lower of your grade and Claude's (`GRADE_RULE` in `src/rules.ts`), wherever a proof grade counts; a review that arrives later rescores on load. With no key, offline, in the browser store or past 10 reviews a day, your own grade stands and the attempt shows Not reviewed with a Review button. Settings shows whether a key was found and today's count.

The server reads the key from the macOS Keychain item `putnam-trainer-anthropic`, or from `ANTHROPIC_API_KEY`, and never sends it to the page. Store it once in Terminal (it prompts for the key, so it stays out of your shell history):

```
security add-generic-password -U -a "$USER" -s putnam-trainer-anthropic -w
```

The server reads it with `/usr/bin/security find-generic-password -s putnam-trainer-anthropic -w`. A review sends only the problem's public PDF (its Web Archive copy when the original's certificate fails), your proof text and the grading rubric; the private statement cache is never read. `POST /api/review` answers a loopback connection only. Tests use a stand-in for the Anthropic endpoint, never the real API.

## Putnam statements (private copy)

Statements are MAA copyright, shown on Kedlaya's archive with permission and not redistributable. The importer keeps a
copy for this machine only: it is never committed, bundled into a build or served beyond this computer's loopback
address, and solutions are never fetched (the authors ask for links, not copies), only linked.

```
npm run statements:import                       # all of 1985-2026
node scripts/import-statements.ts --years 2026  # one year, or 1990-2000, or 2019,2026
node scripts/import-statements.ts --refresh     # fetch again even where a year is cached
npm run statements:check                        # every year has 12 statements and every math span renders
```

It reads each year's `YYYY.tex` from `https://kskedlaya.org/putnam-archive/`. That site's certificate expired on December 12, 2026;
while it fails verification the import reads the Web Archive copy of the same file instead. Certificate checks are never
relaxed: the script refuses to run with `NODE_TLS_REJECT_UNAUTHORIZED=0`. Redirects are followed by hand and every address,
the first and each hop, must be that year's statements file (a solutions file, another year, plain http or another host is
refused). If the Web Archive answers 429 it is waited out as it asks (Retry-After in seconds or as a date); a wait over five
minutes stops the whole run, and the years not reached are reported. A year converts only if its file has exactly the problem
ids of that year (A1-B6 up to 2025, A1-D3 from 2026) and every math span renders in KaTeX; otherwise it is reported by year and
problem, and the year's earlier statements, saved TeX and provenance stay as they were. The TeX is saved before the cache
changes, and a saved TeX is reused only while its sha256 still matches the one recorded with where it came from.

The importer writes only inside `content/private/`; `--dir` pointing anywhere else is refused, as is a folder that reaches outside it through a link. Files are written through a new temporary file and never through an existing link. Each year's provenance records the address that finally answered. A table whose heading spans columns or rows is followed by a note naming which ones. The Vite dev server denies
that folder, and `GET /api/statements` answers only a connection from this machine (403 otherwise, 404 with no cache).

The cache lives in `content/private/statements/` (git-ignored): `statements.json`, keyed by problem id
(`putnam-2019-a1`; 2026 uses `putnam-2026-a1` to `d3`), and `raw/YYYY.tex`. Each entry holds the Markdown with `$...$` and
`$$...$$` KaTeX math, and two links to the year's problem PDF: the archive's own, and a Web Archive lookup that opens the
newest snapshot if the Web Archive holds one. The converter deliberately leaves figures out, so a statement with one shows
a note instead; the PDF is where the figure is. The lookup is not a promise of a copy, and the Web Archive has none of the
2026 PDF yet, so for 2026 C3 and D1 the figure is reachable only once the archive's certificate is renewed. Solutions are linked
only by `solutionUrl(year)`; a statement view never carries the link.

The importer is a separate local tool. No screen renders the cache: the attempt and debug screens show a link to the problem, never its
text. `loadStatementCache()`, `statementViewFor(cache, problemId)` and `withStatements(content, cache)` in `src/statements/` read it for
tools run on this machine, and the content schema still rejects a `statement` field.

## Event types

`attempt.started`, `attempt.paused`, `attempt.resumed`, `idea.marked`, `hint.revealed`, `attempt.finished`,
`journal.saved`, `review.graded` (a recall-card grade, 1-4), `packet.started` (kinds: placement, session, timed,
practice), `packet.finished`, `problem.added`, `settings.changed`, plus the screens' `proof.saved` and `latex.drilled`. Every event is `{id, at, v: 1, type, ...}` with `at`
an ISO time carrying its UTC offset; its date part is the writer's local day. Well-formed events of other types are
ignored, not reported.

## Content sources

No problem statement is stored; each problem links to where it lives for free.

- AMC 8, 10, 12 and AIME: `where` is Po-Shen Loh's past-contest page (`live.poshenloh.com`), `solutionUrl` the Art of Problem Solving wiki page,
  and the answer key is the official one. The prior comes from the AoPS difficulty range of the problem's number, placed inside the range by Loh's
  per-problem rating with one linear map per section (`loh.rating` and `loh.read` record the input and the day it was read).
- Putnam: `where` is Kedlaya's archive PDF of the year, `solutionUrl` its solutions PDF (from 1995), and `officialUrl` the MAA's own PDF for 2018-2025. Kedlaya's certificate does not verify, so each of those PDFs also has a Web Archive copy of itself (`archiveUrl`, `solutionArchiveUrl`; the Web Archive holds no snapshot of Kedlaya's 2017 solutions PDF, so that copy is of the MAA's own 2017 PDF) shown beside the original; the 2026 papers have no snapshot. An exam problem's solution links stay hidden until its whole exam packet is finished. The twelve 2026 problems are marked `withheld: true`: they keep their IDs and any saved work, but nothing new offers them (practice, placement, quizzes, lessons, exams) and they leave the Level Map list; remove the flag once a trusted link to that paper exists. The two exam papers (2012, 2014) carry a second statements-only copy instead, one that opens with a valid certificate (a Web Archive snapshot of the archive's 2012 PDF and a university mirror of 2014).
  Slots 1-2, 3-4 and 5-6 sit at AoPS 7, 8 and 9, moved by half a point where half or more of the top scorers had full marks, or 2% or fewer.
- Handouts and texts (Lerma, Loh's 2026 and 2012 seminars (`loh26`, `loh12`), Zhao, Chen, and Axler's *Linear Algebra Done Right* (`axler`), whose exercises link the free PDF): `where` is the handout PDF at the problem's page; proofs outside analysis and linear algebra are `ladderOnly`.
- Technique cards link a page that teaches the idea and a page that works an example. `scripts/check-links.ts` opens every link once with a browser
  user agent; run it by hand when content changes, since third-party sites can fail without any change here.
- `scripts/check-links.ts` prints one row per committed problem and technique link: status, address, final address and a note. Only a 200 at a trusted
  address counts as opened. A certificate failure prints `CERT-<code>`, and AoPS and maa.org answer scripts 403 behind a challenge, so those rows are
  counted as not proven by the script and need a person to open a sample in a browser. Any other non-200 fails the run (exit 1).
- `scripts/verify-keys.ts` compares every committed answer key, practice and exam, with readings that are not the source of the keys: the AoPS Wiki
  answer-key page of each sitting (`scripts/answer-readings.json`, read in a browser), each of three public AIME datasets as a reading of its own, and
  `scripts/hand-readings.json`, the six handout answers worked out from the printed statement with the working beside each. It exits 1 on a mismatch,
  on two readings that disagree, or on a key a reading records as having no correct choice, and 2 when some key has no reading, so incomplete
  coverage never reads as a pass. A problem the contest accepted two choices for (AMC 12B 2012 #12, D or E) lists the extra choice in `alsoAccepted`.
- A packet saved before its problems left practice (retired stubs, newly reserved exam problems) keeps its recorded work readable. Its screens offer no Start
  on such a row; a saved weekly session naming one is read-only and no longer scheduled; a finished quiz is retaken only with the problems still offered;
  the Finish button records the rows it could not offer in `packet.finished.skipped` and only those are not counted as misses, while a quiz finished
  earlier keeps the result it had; and an old attempt on one opens as a record with no source, checker, hint or solution link, showing its saved proof
  versions, any draft kept on the device and its saved journal text.
- A lesson is mastered from solves only once its level is open and its exercises are reached, and a knowledge miss on a locked lesson's problem sends no one to it. A locked technique shows its name and what it needs: no trigger, links, exercises or recognition card, and Today never offers it as a prerequisite.
- `content/problems/retired.yaml` holds bare stubs for the removed own problems, the three removed contest problems and `zhao-a34-linalg-08` (the same problem as Putnam 2002 B6, whose one live id is `putnam-2002-b6`) so a log written before the links keeps its attempts and credit.
  They have no answer or hints, are `ladderOnly`, and appear in no ladder or listing. A `problem.added` record that still carries a `statement` replays with the text dropped.
- A beginner at 1000 has no problem in the 55-75% band, because every shipped level 1 prior is 1000 or more. The plan then offers the easiest
  unattempted AMC 8 problem as the first task (reason `easy-start`), and the published scale and bands are unchanged.
- `exam: true` problems belong to the exam papers in `exams.yaml` and are never practice: three AMC 8, three AMC 12, three AIME and the 2012 and 2014 Putnams.

## Calls the spec left open

- `settings.experience`: `none` starts the four core tracks at 1000 with level 1 open and no placement; `some` (or unset) starts at 1300 and offers placement over levels 1-6. `settings.changed` with `startRatings` overrides either for a track that has no attempts yet.
- Outcomes: `solved`, `partial` (half the score of a solve at the same hint depth; for a graded written proof (`solved` or `partial`) the score is the grade divided by 10, whatever the outcome, and the grade sets the outcome: 8-10 is `solved`, 0-2 is `partial`), `read-solution` (always 0.1), `parked`
  (no rating change; returns after 7 days).
- A re-solve is due 14 days after any finish that was not a clean solve; any later attempt on the problem answers it.
- Placement: the highest level at which a placement problem was completed as a solve (finished as solved, and for a proof graded 8 or more) scoring 0.6 or more becomes that track's start node. A partial result is recorded but sets no node.
- The week-8 then-versus-now milestone needs six week-1 problems successfully re-solved from week 8 on with a first-idea time on both attempts.
- Level n's window for a problem's rating prior is 925+150(n-1) to 1075+150(n-1), for nine levels (AoPS 1-9); a level passes at its window top plus 5 solves. Load rejects a problem whose declared level's window does not hold its prior.
- Even levels (2, 4, 6, 8) also need the Genin, Chunin, Jonin or Kage hat, earned only by a passed rank exam from `content/exams.yaml` (pass at 1075/1375/1675/1975 performance; eligible after passing L1/L3/L5 in 3 of 4 core tracks, L7 in 3 of 6; 7-day retake). Exam problems never enter practice, and exam attempts allow no hints.
- Daily XP: `settings.dailyXpGoal` (20-120, default 45) is the day's budget; `xpOf` reports today and per-day XP, `courseOf` the whole-course progress and finish date, `focusOf` the level k focus at 50k(k+1) XP.
- A technique is taught at a level where at least two of its `apply` exercises are already reached (their level is open), so a lesson is never empty: the lesson, the graph's lesson readiness, reviews, quizzes and the knowledge-miss follow-up all offer only reached exercises.
- Statements are never stored in the content files, and the schema rejects a `statement` field; the private cache described above is a separate tool.
- Proof grades follow the Putnam graders: only 0, 1, 2, 8, 9 and 10 are offered (10 complete and correct; 9 complete with a small slip; 8 complete with a small gap anyone could fill; 2 real progress but a real gap; 1 some progress; 0 nothing of value). A written proof is a solve only at 8 or more (`PROOF_SOLVE_GRADE`), for node solves, placement start nodes, the Putnam solved tally and the week-8 re-solve; answer problems keep the 0.6 line. The log still accepts a grade of 0-10, so an old 3-7 grade keeps its score but is no longer a solve.
- A written proof without a self-grade earns no rating or solve credit and is reported, but its re-solve and miss follow-ups still happen.
- Analysis and linear algebra have no nodes at levels 1-4. Their level 5 node opens with any core level 5 node and lifts their rating to 1600 if it is lower.
- From week 8 the weekly session waits until the proof gate is open (four proofs graded 8 or more) and a level 7 node is open and the plan says how many are missing; a session already started is resumed regardless.
- On a stretch day a fitting rewrite of a weak graded proof takes the slot first; otherwise an in-band stretch problem that does not fit the minutes remaining after the work already scheduled that day is still listed, marked `optional` and outside the budget, so the required plan is unchanged and the learner chooses whether to take the extra time.
- Once a Putnam problem is unlocked, none of the unlocked ones falls in the stretch (35-50%) or frontier (55-75%) band for any track that unlocked it, and none has been tried, the plan adds one optional `putnam-intro` item for the easiest unlocked Putnam problem that has hints (untimed, hints allowed, outside the day's minutes); with no hinted candidate nothing is offered, and its reason says harder than usual below 35%, easier above 75%, otherwise outside the bands.
- The weekly sitting runs at the 2026 Putnam's pace: two packets of three problems, 90 minutes each (read 10, work 70, check 10; `PUTNAM_QUARTER_MINUTES`), 180 minutes a week (`SESSION_MINUTES`). Each packet is its own sitting: packet 2 may start on a later day, the sitting stays on Today until finished, and Today names the packet that waits. A resumed sitting lists 30 minutes per problem left. The milestone is "First weekly sitting".
- The weekly session is one recorded packet of six problems from one old Putnam half. The plan keeps the session listed, in any week or weekday, until its packet is finished: it lists the problems with no finished session-mode attempt begun inside the session (learn-mode and placement attempts of the same problem do not count), and a finish action once all six are done; a packet id or finish is recorded once.
- The page uses the file server by default; if it is down the page shows an error and keeps trying the file, never switching progress to another store. The browser store is opt-in (`?store=browser` or `VITE_PROGRESS_STORE=browser`).
- Weeks 1-8 content: contest practice for levels 1-6 comes from AMC 8, 10, 12 and AIME problems (linked, never stored); handout problems fill the analysis and linear algebra bridge and the technique ladders, and a problem marked `ladderOnly` is never offered by the frontier or a placement probe, so a written proof outside the bridge reaches the learner through a lesson or the proof route, not in week 1. Putnam problems stay out of quizzes and placement probes until the proof gate is open, and while two Putnam picks fit equally in weeks 1-8 the hinted one wins.
- Proof route: from week 3, while the gate is closed, the plan adds one mandatory `proof-gate` item per day, the next written proof below level 7 in an open node (unattempted first, then by rating), so the gate opens without lowering its grade of 8 or more. `content/references.yaml` holds Prof. Omar's exercise index and the AoPS Volume 2 chapter map as links only; no plan reads it.
- Engine tests read `tests/fixtures/engine-content/` (a small explicit catalog), never the shipped content; `tests/weeks.test.ts` and `tests/journey-weeks.test.ts` read the shipped content.
- Only the roadmap, techniques, references and `content/problems/*.yaml` are bundled; `content/private/` is never built into the page.

## Technique graph (PUT-5 K1-K6)

- `techniques.yaml` entries take `prerequisites: [ids]` (default none) and an required `teach` and `example` links (`{title, url}`). Load fails on an unknown id, a self-reference or a cycle.
- `State.skills[id]` is `locked | ready | learning | mastered`. Two successful attempts in a row on problems using a technique master it once its prerequisites are mastered. It is `ready` only while its prerequisites are mastered and the node of its level (on its first track) is unlocked or passed; otherwise it is `locked`. Mastery creates the technique's recall card (first asked tomorrow). An attempt reviews that card (score 0.8+ Good, 0.6+ Hard, else Again) and credits each prerequisite `score x 0.5^depth`; a prerequisite card due within 7 days of a successful use at depth 1 is pushed to day 7.
- The planner orders recall, quiz, prerequisite gap (the weakest prerequisite after a knowledge miss), technique reviews (5 at most, 15 minutes, mixed across tracks), one lesson (a technique with `ladder.apply` problems, not a sibling of one taught that day), then the existing items. Frontier and stretch problems never use a locked technique. New kinds: `lesson`, `skill-review`, `quiz`; frontier and stretch items may carry an `alternate`.
- Placement: a solved placement problem masters its techniques and their prerequisites (first review after 7 and 14 days). After a miss, `nextPlacementProblem` picks a problem from the nearest unmastered prerequisite; attempts on it in placement mode count.
- Quiz: packets whose id starts with `quiz-` and kind `timed`. Due after 150 XP since the last quiz started. Missed, hinted or unfinished problems return their techniques as a review the next day.
- `xpOf(state)`: problem attempts earn working minutes (at most 1.5x planned) at half on finish and half when the journal is saved; lessons, reviews and quizzes earn minutes x score; a flashcard earns rating/4 of a minute. Goal is dailyXpGoal x 7.
- Until the content has at least one prerequisite edge (PUT-4), technique cards, lessons, reviews and quizzes stay out of the plan so today's plans are unchanged; mastery is still tracked.
