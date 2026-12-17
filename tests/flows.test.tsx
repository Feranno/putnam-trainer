import { act } from "preact/test-utils";
// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { advance, flush, mount, model, type Harness } from "./ui.ts";
import { graphContent } from "./graphContent.ts";
import { Log } from "./helpers.ts";
import { safeHref } from "../src/ui/common.tsx";
import { readExtras } from "../src/ui/extras.ts";
import { layout, nextStep } from "../src/ui/screens/graph.tsx";
import type { Technique } from "../src/schema.ts";

// Intent (PUT-5 accepted plan, as the PUT-21 review applied it): an attempt resumes only in its own activity and packet;
// forms belong to one attempt; a quiz is checked, hint-free and bounded by its stated time; a typed proof is never lost,
// reopens, and is compared on a rewrite; the roadmap's steps are the ones Today lists; untrusted content never navigates.

let h: Harness | undefined;
afterEach(() => {
  h?.unmount();
  h = undefined;
});

const log = (): Log => new Log("2026-12-21", 18);
const events = (): { type: string; [k: string]: unknown }[] => h!.store.events();

function quizLog(): { text: string; ids: string[] } {
  const l = log();
  const ids = ["own-q-1", "own-q-2", "own-q-3", "own-q-4"];
  ids.forEach((id, i) => l.addProblem({ id, label: `Quiz ${i + 1}`, tracks: ["algebra"], level: 1, rating: 1200, answer: "1", techniques: ["am-gm"], hints: ["a", "b", "c"] }));
  // An older, still open attempt of the first quiz problem, begun before the quiz existed.
  l.add("attempt.started", { problemId: "own-q-1", mode: "learn" });
  l.add("packet.started", { packetId: "quiz-1", kind: "timed", problemIds: ids });
  return { text: l.text(), ids };
}

describe("resuming an attempt", () => {
  it("starts a fresh quiz attempt rather than resuming an older open attempt that replay would not credit to the quiz", async () => {
    h = await mount({ text: quizLog().text, content: graphContent(), hash: "#/quiz/quiz-1", now: "2026-12-21T18:00:30-08:00" });
    await h.click("Start");
    expect(events().filter((e) => e.type === "attempt.started" && e.problemId === "own-q-1")).toHaveLength(2);
    const attempts = Object.values(model.value!.loaded.state.attempts).filter((a) => a.problemId === "own-q-1");
    expect(attempts.map((a) => [a.activity, a.packetId])).toEqual([["problem", undefined], ["quiz", "quiz-1"]]);
  });

  it("continues an unfinished lesson exercise before offering the next one", async () => {
    h = await mount({ text: log().placeAt(2).text(), content: graphContent(), hash: "#/lesson/am-gm" });
    await h.click("Start practice problem 1");
    await h.go("#/lesson/am-gm");
    expect(h.text()).toContain("Continue practice problem 1");
    await h.click("Continue practice problem 1");
    expect(events().filter((e) => e.type === "attempt.started" && e.mode === "learn" && e.problemId === "own-fx-1")).toHaveLength(1);
  });
});

describe("forms belong to one attempt", () => {
  it("does not carry a typed answer from one attempt to another through browser history", async () => {
    const l = log();
    l.addProblem({ id: "own-a-1", label: "A", tracks: ["algebra"], level: 1, rating: 1200, answer: "1" });
    l.addProblem({ id: "own-a-2", label: "B", tracks: ["algebra"], level: 1, rating: 1200, answer: "2" });
    const a = l.add("attempt.started", { problemId: "own-a-1", mode: "learn" });
    const b = l.add("attempt.started", { problemId: "own-a-2", mode: "learn" });
    h = await mount({ text: l.text(), hash: `#/problem/${a}` });
    await h.type("Answer", "1");
    await h.click("Check");
    expect(h.text()).toContain("Correct.");
    await h.go(`#/problem/${b}`);
    expect((h.root.querySelector("form input") as HTMLInputElement).value).toBe("");
    expect(h.text()).not.toContain("Correct.");
  });
});

describe("a quiz is checked, hint-free and bounded by its time", () => {
  it("will not record a known answer as solved without checking it", async () => {
    h = await mount({ text: quizLog().text, content: graphContent(), hash: "#/quiz/quiz-1", now: "2026-12-21T18:00:30-08:00" });
    await h.click("Start");
    const finish = [...h.root.querySelectorAll("button")].find((b) => b.textContent === "Finish attempt") as HTMLButtonElement;
    expect(finish.disabled).toBe(true);
  });

  it("appends no hint when the h key is pressed during a quiz problem", async () => {
    h = await mount({ text: quizLog().text, content: graphContent(), hash: "#/quiz/quiz-1", now: "2026-12-21T18:00:30-08:00" });
    await h.click("Start");
    advance(30);
    await flush();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "h" }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "h" }));
    await flush();
    expect(events().filter((e) => e.type === "hint.revealed")).toEqual([]);
    expect(h.text()).toContain("No hints in a quiz");
  });

  it("shows the time left on the problem, closes new problems at zero, and lets the learner finish with work undone", async () => {
    h = await mount({ text: quizLog().text, content: graphContent(), hash: "#/quiz/quiz-1", now: "2026-12-21T18:00:30-08:00" });
    await h.click("Start");
    expect(h.text()).toMatch(/Quiz time left: 2[45]:\d\d/);
    advance(26);
    await h.go("#/today");
    await h.go("#/quiz/quiz-1");
    const buttons = (): HTMLButtonElement[] => [...h!.root.querySelectorAll("button")] as HTMLButtonElement[];
    // The open first problem can still be continued; unstarted ones cannot be begun; Finish is allowed.
    const starts = buttons().filter((b) => b.textContent === "Start");
    expect(starts).toHaveLength(3);
    expect(starts.every((b) => b.disabled)).toBe(true);
    expect(buttons().find((b) => b.textContent === "Continue")?.disabled).toBe(true);
    const before = events().length;
    await h.click("Continue");
    expect(events().length).toBe(before);
    // A bookmarked problem route is closed too: no answer and no Finish attempt, only the way back.
    const id = Object.keys(model.value!.loaded.state.attempts).at(-1)!;
    await h.go(`#/problem/${id}`);
    expect(h.text()).toContain("This quiz is closed for new work");
    expect(h.root.querySelector("form input")).toBeNull();
    await h.go("#/quiz/quiz-1");
    await h.click(/^Finish quiz/);
    expect(events().filter((e) => e.type === "packet.finished")).toHaveLength(1);
    expect(model.value!.loaded.state.quizzes[0]?.results).toEqual([{ techniqueId: "am-gm", passed: false }]);
  });
});

describe("a typed proof", () => {
  const open = (): { text: string; id: string } => {
    const l = log();
    const id = l.add("attempt.started", { problemId: "chen-otis-22", mode: "learn" });
    return { text: l.text(), id };
  };

  it("is kept when the learner leaves the screen and comes back", async () => {
    const { text, id } = open();
    h = await mount({ text, hash: `#/problem/${id}` });
    await h.type("Your proof", "Induction on $n$.");
    await h.go("#/today");
    await h.go(`#/problem/${id}`);
    expect((h.root.querySelector("textarea") as HTMLTextAreaElement).value).toBe("Induction on $n$.");
  });

  it("is saved with the finish, shown on the finished attempt, and offered on a rewrite of the same problem", async () => {
    const { text, id } = open();
    h = await mount({ text, hash: `#/problem/${id}` });
    await h.type("Your proof", "By induction, $1+3+\\dots+(2n-1)=n^2$.");
    await h.click("8");
    await h.click("Finish attempt");
    const saved = events().filter((e) => e.type === "proof.saved");
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ attemptId: id, version: 1, markdown: "By induction, $1+3+\\dots+(2n-1)=n^2$." });
    expect(events().map((e) => e.type).slice(-2)).toEqual(["proof.saved", "attempt.finished"]);
    await h.go(`#/problem/${id}`);
    expect(h.text()).toContain("Your saved proof");
    expect(h.text()).toContain("By induction");
    // A rewrite is a new attempt on the same problem; it compares against that proof.
    const second = (await import("../src/ui/model.ts")).makeEvent("attempt.started", { problemId: "chen-otis-22", mode: "learn" });
    await (await import("../src/ui/model.ts")).act([second]);
    await h.go(`#/problem/${second.id}`);
    expect(h.text()).toContain("Your proof from the earlier attempt on this problem");
    expect(h.text()).toContain("By induction");
  });

  it("previews Markdown as formatted text and flags an unmatched dollar sign inline without blocking save", async () => {
    const { text, id } = open();
    h = await mount({ text, hash: `#/problem/${id}` });
    await h.type("Your proof", "**Claim.** Let $x be real.\n\n- first\n- second");
    const preview = h.root.querySelector(".preview-box") as HTMLElement;
    expect(preview.querySelector("strong")?.textContent).toBe("Claim.");
    expect([...preview.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["first", "second"]);
    expect(h.root.querySelector(".errors")?.textContent).toContain("no closing dollar sign");
    const save = [...h.root.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Save version")) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
  });
});

describe("untrusted imported content", () => {
  it("links only ordinary web addresses", () => {
    expect(safeHref("https://artofproblemsolving.com/x")).toBe("https://artofproblemsolving.com/x");
    expect(safeHref("javascript:alert(1)")).toBeUndefined();
    expect(safeHref("data:text/html,<b>x</b>")).toBeUndefined();
    expect(safeHref("AoPS Vol. 2, ch. 3")).toBeUndefined();
  });

  it("shows a problem whose source is a script address as text, not as a link", async () => {
    const l = log();
    l.addProblem({ id: "own-x-1", label: "Odd source", tracks: ["algebra"], level: 1, rating: 1200, where: "javascript:alert(1)" });
    const id = l.add("attempt.started", { problemId: "own-x-1", mode: "learn" });
    h = await mount({ text: l.text(), hash: `#/problem/${id}` });
    expect(h.root.querySelector('a[href^="javascript"]')).toBeNull();
    expect(h.text()).toContain("javascript:alert(1)");
  });

  it("reads a proof.saved whose attempt id is an inherited property name as an ordinary key", () => {
    const line = JSON.stringify({ v: 1, id: "x-1", at: "2026-12-21T18:00:00-08:00", type: "proof.saved", attemptId: "constructor", version: 1, markdown: "text" });
    const extras = readExtras(`${line}\n`);
    expect(extras.drafts["constructor"]).toHaveLength(1);
    expect(extras.drafts["toString"]).toBeUndefined();
  });
});

describe("the log's own trouble is shown, not hidden", () => {
  it("names an unreadable line and says the file is unchanged", async () => {
    const text = `${log().text()}not json at all\n`;
    h = await mount({ text, hash: "#/today" });
    expect(h.text()).toContain("1 line of your log could not be read");
    expect(h.text()).toContain("the file is not changed");
    expect(h.store.text).toBe(text);
  });
});

describe("the roadmap and Today share their steps", () => {
  const gateLog = (): string => log().openProofGate().text();

  it("lays a technique below every prerequisite even when two share a column", () => {
    const t = (id: string, prerequisites: string[]): Technique => ({ id, name: id, tracks: ["algebra"], prerequisites }) as unknown as Technique;
    const pos = layout([t("c", ["a", "b"]), t("b", ["a"]), t("a", []), t("d", [])]);
    const row = (id: string): number => pos.get(id)!.row;
    expect(row("b")).toBeGreaterThan(row("a"));
    expect(row("c")).toBeGreaterThan(row("b"));
    expect(new Set([...pos.values()].map((p) => `${p.col}:${p.row}`)).size).toBe(4);
  });

  // Intent (review of PUT-25): a beginner who chose experience none sees no placement, and L2 names the solves and the rank exam together.
  it("shows a beginner no placement and names both the solves and the Genin exam for level 2", async () => {
    h = await mount({ text: log().settings({ experience: "none" }).text(), content: graphContent(), hash: "#/" });
    expect(h.text()).not.toContain("Placement: where do you start?");
    await h.go("#/map?cell=algebra:2");
    expect(h.text()).toContain("It needs 3 solves in L1 and the Genin exam: 0 so far.");
  });

  it("gives a locked level the unlock condition and its past problems once it is open", async () => {
    h = await mount({ text: gateLog(), content: graphContent(), hash: "#/map?cell=algebra:5" });
    expect(h.text()).toContain("It needs 3 solves in L4 Chūnin: 0 so far.");
    await h.go("#/map?cell=algebra:1");
    expect(h.text()).toContain("Any problem here can be started, new or old.");
    await h.click("Start");
    expect(events().filter((e) => e.type === "attempt.started").length).toBeGreaterThan(0);
    expect(location.hash).toMatch(/^#\/problem\//);
  });

  it("offers a review from the graph only when one is due", async () => {
    const l = log();
    for (const id of ["own-fx-1", "own-fx-2"]) l.attempt(id, { minutes: 5 });
    h = await mount({ text: l.text(), content: graphContent(), hash: "#/graph?node=am-gm" });
    expect(model.value!.loaded.state.skills["am-gm"]?.status).toBe("mastered");
    expect(h.text()).toContain("Next review");
    expect([...h.root.querySelectorAll("button")].map((b) => b.textContent)).not.toContain("Review it");
  });
});

// Intent (PUT-21 review of dc405b8): the repaired assessment, session, packet, roadmap, placement, notation and progress paths.

describe("the log is durable and truthful about imports", () => {
  it("reads the log again and says lines may have been added when an import fails part-way", async () => {
    h = await mount({ text: log().text(), hash: "#/settings" });
    const input = h.root.querySelector('input[type="file"]') as HTMLInputElement;
    const real = h.store.append.bind(h.store);
    h.store.append = async () => { throw new Error("disk full"); };
    const file = new File([`${JSON.stringify({ v: 1, id: "e-imp-1", at: "2026-12-21T18:30:00-08:00", type: "idea.marked", attemptId: "nothing" })}\n`], "x.jsonl");
    Object.defineProperty(input, "files", { value: [file] });
    await (await import("preact/test-utils")).act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush();
    h.store.append = real;
    expect(h.text()).toContain("Some lines may have been added");
    expect(h.text()).not.toContain("Nothing was changed");
  });
});

describe("an ordinary start never lands in a quiz", () => {
  it("sends a problem of the open quiz through the quiz instead of starting a learn attempt replay would credit to it", async () => {
    const q = quizLog();
    h = await mount({ text: q.text, content: graphContent(), hash: "#/graph?tab=map&cell=algebra:1", now: "2026-12-21T18:00:30-08:00" });
    const start = (await import("../src/ui/actions.ts")).startAttempt;
    await start(model.value!.loaded.state, "own-q-2", "learn", "today");
    expect(location.hash).toBe("#/quiz/quiz-1");
    expect(events().filter((e) => e.type === "attempt.started" && e.problemId === "own-q-2")).toEqual([]);
  });
});

describe("a quiz past its limit or after it finished", () => {
  it("offers no answer check and no Finish attempt on an open quiz problem once time is up, only the way back to the quiz", async () => {
    h = await mount({ text: quizLog().text, content: graphContent(), hash: "#/quiz/quiz-1", now: "2026-12-21T18:00:30-08:00" });
    await h.click("Start");
    const id = Object.keys(model.value!.loaded.state.attempts).at(-1)!;
    advance(26);
    await h.go("#/today");
    await h.go(`#/problem/${id}`);
    expect(h.root.querySelector("form input")).toBeNull();
    expect([...h.root.querySelectorAll("button")].map((b) => b.textContent)).not.toContain("Finish attempt");
    expect(h.text()).toContain("This quiz is closed for new work");
  });

  it("gives a quiz proof no notation drill offer and no earlier attempt's proof", async () => {
    const l = log();
    l.addProblem({ id: "own-qp-1", label: "Proof quiz", tracks: ["number-theory"], level: 4, rating: 1900, kind: "proof", techniques: ["am-gm"] });
    const old = l.add("attempt.started", { problemId: "own-qp-1", mode: "learn" });
    l.add("attempt.finished", { attemptId: old, outcome: "partial", minutes: 5, selfGrade: 3, missType: "execution" });
    l.add("packet.started", { packetId: "quiz-1", kind: "timed", problemIds: ["own-qp-1"] });
    const saved = JSON.stringify({ v: 1, id: "e-old-proof", at: "2026-12-21T18:10:00-08:00", type: "proof.saved", attemptId: old, version: 1, markdown: "Old proof text." });
    h = await mount({ text: `${l.text()}${saved}\n`, content: graphContent(), hash: "#/quiz/quiz-1", now: "2026-12-21T18:20:00-08:00" });
    await h.click("Start");
    expect(h.root.querySelector(".proof")).not.toBeNull();
    expect(h.text()).not.toContain("Old proof text");
    expect(h.text()).not.toContain("A one-minute drill first");
  });
});

describe("a weekly session", () => {
  const six = (): string => {
    const l = log();
    const ids = [1, 2, 3, 4, 5, 6].map((n) => `own-s-${n}`);
    ids.forEach((id, i) => l.addProblem({ id, label: `Session ${i + 1}`, tracks: ["number-theory"], level: 4, rating: 1900, kind: "proof", techniques: [] }));
    l.add("packet.started", { packetId: "session-1", kind: "session", problemIds: ids });
    return l.text();
  };
  const grade = async (label: string, value: string): Promise<void> => {
    await h!.click(value, h!.root.querySelector(`[aria-label="Grade for ${label}"]`) as HTMLElement);
  };

  it("counts the packet's 90 minutes once, shows time up, and stores no more than 90 minutes however long the learner kept working", async () => {
    h = await mount({ text: six(), hash: "#/session/session-1" });
    await h.click("Start packet 1");
    advance(130);
    await h.go("#/today");
    await h.go("#/session/session-1");
    expect(h.text()).toContain("Time is up");
    for (const n of [1, 2, 3]) await grade(`Session ${n}`, "8");
    await h.click("Finish packet 1");
    const mins = events().filter((e) => e.type === "attempt.finished").map((e) => e.minutes as number);
    expect(mins.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(90);
    expect(mins.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
  });

  it("keeps packet one's graded problems with their hints and solution links while packet two is open", async () => {
    h = await mount({ text: six(), hash: "#/session/session-1" });
    await h.click("Start packet 1");
    for (const n of [1, 2, 3]) await grade(`Session ${n}`, "9");
    await h.click("Finish packet 1");
    const panel = h.root.querySelector('[aria-label="Packet 1 graded"]') as HTMLElement;
    expect(panel.textContent).toContain("27 of 30");
    expect(panel.querySelectorAll("a")).toHaveLength(3);
  });

  it("pauses the running problem when another is resumed from its own screen, so one clock runs", async () => {
    h = await mount({ text: six(), hash: "#/session/session-1" });
    await h.click("Start packet 1");
    const [a1, a2] = Object.values(model.value!.loaded.state.attempts);
    expect(a1!.workStartedMs).not.toBeNull();
    expect(a2!.workStartedMs).toBeNull();
    await h.go(`#/problem/${a2!.id}`);
    await h.click(/^Resume/);
    const now = Object.values(model.value!.loaded.state.attempts);
    expect(now.filter((a) => a.workStartedMs !== null).map((a) => a.id)).toEqual([a2!.id]);
  });

  it("does not let a problem be resumed from its own screen after the 90 minutes", async () => {
    h = await mount({ text: six(), hash: "#/session/session-1" });
    await h.click("Start packet 1");
    const [, a2] = Object.values(model.value!.loaded.state.attempts);
    advance(100);
    await h.go(`#/problem/${a2!.id}`);
    await h.click(/^Resume/);
    expect(model.value!.loaded.state.attempts[a2!.id]!.workStartedMs).toBeNull();
  });

  it("saves the proof text left in an editor when the packet is graded", async () => {
    h = await mount({ text: six(), hash: "#/session/session-1" });
    await h.click("Start packet 1");
    const [a1] = Object.values(model.value!.loaded.state.attempts);
    await h.go(`#/problem/${a1!.id}`);
    await h.type("Your proof", "Session proof text.");
    await h.go("#/session/session-1");
    for (const n of [1, 2, 3]) await grade(`Session ${n}`, "8");
    await h.click("Finish packet 1");
    expect(events().filter((e) => e.type === "proof.saved")).toMatchObject([{ attemptId: a1!.id, markdown: "Session proof text." }]);
    await h.go(`#/problem/${a1!.id}`);
    expect(h.text()).toContain("Session proof text.");
  });
});

describe("a proof draft belongs to its store", () => {
  it("is not shown when the same attempt id is opened against the other store's history", async () => {
    const l = log();
    const id = l.add("attempt.started", { problemId: "chen-otis-22", mode: "learn" });
    h = await mount({ text: l.text(), hash: `#/problem/${id}` });
    await h.type("Your proof", "Typed against the file store.");
    expect(Object.keys(localStorage).filter((k) => k.startsWith("putnam.draft.")).every((k) => k.startsWith("putnam.draft.file."))).toBe(true);
  });
});

describe("the planner's reviews and the graph agree", () => {
  it("offers Review only for a technique the day's review queue holds", async () => {
    const l = log();
    for (const id of ["own-fx-1", "own-fx-2"]) l.attempt(id, { minutes: 5 });
    h = await mount({ text: l.text(), content: graphContent(), now: "2026-12-30T10:00:00-08:00", hash: "#/graph?node=am-gm" });
    const sk = model.value!.loaded.state.skills["am-gm"]!;
    const queued = model.value!.plan.items.some((i) => i.kind === "skill-review" && i.techniqueIds?.includes("am-gm"));
    expect(sk.status).toBe("mastered");
    expect(sk.dueDay! <= "2026-12-30").toBe(true);
    expect([...h.root.querySelectorAll("button, a")].some((b) => b.textContent === "Review it")).toBe(queued);
  });
});

describe("the placement notation check", () => {
  const placed = (): string => {
    const l = log();
    const ids = ["own-p-1"];
    l.addProblem({ id: "own-p-1", label: "Place 1", tracks: ["algebra"], level: 1, rating: 1200, answer: "1" });
    l.add("packet.started", { packetId: "placement-1", kind: "placement", problemIds: ids });
    return l.text();
  };

  it("is offered before finishing early and resumes after the answered expressions on reload", async () => {
    h = await mount({ text: placed(), hash: "#/today" });
    await h.click("Start");
    await h.type("Answer", "1");
    await h.click("Check");
    await h.click("Finish attempt");
    await h.go("#/today");
    expect(h.text()).toContain("Notation check 1 of 4");
    await h.click("I don't know this");
    const saved = h.store.text;
    h.unmount();
    h = await mount({ text: saved, hash: "#/today" });
    expect(h.text()).toContain("Notation check 2 of 4");
    expect(events().filter((e) => e.type === "latex.drilled")).toHaveLength(1);
  });
});

describe("a notation round", () => {
  it("accepts one result per round: the input is locked after Check until Next", async () => {
    h = await mount({ text: log().text(), hash: "#/latex?drill=basics" });
    const drill = (await import("../src/ui/latex.ts")).DRILLS[0]!;
    await h.go(`#/latex?drill=${drill.id}`);
    await h.type("Your LaTeX", "x");
    await h.click("Check");
    const input = h.root.querySelector(".drill input") as HTMLInputElement;
    expect(input.readOnly).toBe(true);
    expect(events().filter((e) => e.type === "latex.drilled")).toHaveLength(1);
  });
});

describe("progress through the current week", () => {
  it("lists a plateau week after the last new mastery instead of stopping at the last mastery", async () => {
    const { masteredByWeek, transferByWeek } = await import("../src/ui/progressData.ts");
    const l = new Log("2026-12-07", 19);
    for (const id of ["own-fx-1", "own-fx-2"]) l.attempt(id, { minutes: 5 });
    h = await mount({ text: l.text(), content: graphContent(), now: "2026-12-30T10:00:00-08:00", hash: "#/progress" });
    const state = model.value!.loaded.state;
    const rows = masteredByWeek(state, "2026-12-30");
    expect(rows.length).toBe(4);
    expect(rows[3]!.mastered).toBe(rows[0]!.mastered);
    expect(transferByWeek(state, "2026-12-30").length).toBe(4);
  });
});

describe("a triage packet on Today", () => {
  const packetLog = (): Log => {
    const l = new Log("2026-12-07", 19);
    l.attempt("amc8-2007-1", { missType: "triage", outcome: "partial" });
    l.day("2026-12-08", 9);
    l.add("attempt.started", { problemId: "amc8-2005-1", mode: "learn" });
    l.tick(10);
    l.add("packet.started", { packetId: "timed-2026-12-08", kind: "timed", problemIds: ["amc8-2005-1", "amc8-2003-2"] });
    return l;
  };

  it("keeps the problems recorded when it started, shows its timer, and begins a new attempt rather than resuming one from before the packet", async () => {
    h = await mount({ text: packetLog().text(), now: "2026-12-08T09:20:00-08:00", hash: "#/today" });
    expect(h.text()).toContain("planned minutes");
    const card = [...h.root.querySelectorAll("li.task")].find((li) => li.textContent?.includes("Timed packet"))!;
    expect([...card.querySelectorAll("ul.list li span")].map((s) => s.textContent)).toEqual([model.value!.loaded.state.catalog["amc8-2005-1"]!.label, model.value!.loaded.state.catalog["amc8-2003-2"]!.label]);
    await h.click("Start", card);
    expect(events().filter((e) => e.type === "attempt.started" && e.problemId === "amc8-2005-1")).toHaveLength(2);
    expect(location.hash).toMatch(/^#\/problem\//);
  });
});

describe("the review's daily drills", () => {
  it("drops a drill practised today once its round is closed and does not bring another in", async () => {
    const drills = (await import("../src/ui/latex.ts")).DRILLS;
    const l = new Log("2026-12-07", 19);
    const lines = drills.slice(0, 2).flatMap((d, i) => [0, 1].map((k) => JSON.stringify({ v: 1, id: `e-d${i}${k}`, at: `2026-12-0${7 + k}T19:0${i}:00-08:00`, type: "latex.drilled", drillId: d.id, correct: true })));
    h = await mount({ text: `${l.text()}${lines.join("\n")}\n`, now: "2026-12-30T10:00:00-08:00", hash: "#/review" });
    const names = (): string[] => [...h!.root.querySelectorAll("li.task span")].map((s) => s.textContent ?? "").filter((t) => drills.some((d) => d.name === t));
    const before = names();
    expect(before.length).toBeGreaterThan(0);
    await h.click("Practise");
    const drill = drills.find((d) => d.name === before[0])!;
    await h.type("Your LaTeX", drill.targets[0]!.tex);
    await h.click("Check");
    await h.click("Done");
    expect(names()).toEqual(before.slice(1));
  });
});

// Intent (PUT-21 review of 2937342): deadlines hold when an action runs, replay credits no time past the cutoff, and the
// graph, Today and Review name one next step.

describe("deadlines are enforced when the action runs", () => {
  it("records nothing from a quiz screen left open past the limit: no Start, no late proof, no Finish attempt", async () => {
    const l = log();
    l.addProblem({ id: "own-qp-1", label: "Proof quiz", tracks: ["number-theory"], level: 4, rating: 1900, kind: "proof", techniques: ["am-gm"] });
    l.addProblem({ id: "own-qp-2", label: "Second", tracks: ["algebra"], level: 1, rating: 1200, answer: "1", techniques: ["am-gm"] });
    l.add("packet.started", { packetId: "quiz-1", kind: "timed", problemIds: ["own-qp-1", "own-qp-2"] });
    h = await mount({ text: l.text(), content: graphContent(), hash: "#/quiz/quiz-1", now: "2026-12-21T18:20:00-08:00" });
    await h.click("Start");
    await h.type("Your proof", "Written in time.");
    advance(30);
    const before = events().length;
    await h.click(/^Mark first idea/);
    expect(events().length).toBe(before);
    await h.type("Your proof", "Written after the limit.");
    await h.click("8");
    await h.click("Finish attempt");
    expect(events().length).toBe(before);
    expect((h.root.querySelector("textarea") as HTMLTextAreaElement).value).not.toContain("after the limit");
  });

  it("refuses a Start pressed on a quiz list that was drawn with the clock still running", async () => {
    h = await mount({ text: quizLog().text, content: graphContent(), hash: "#/quiz/quiz-1", now: "2026-12-21T18:20:00-08:00" });
    const start = (): HTMLButtonElement => [...h!.root.querySelectorAll("button")].find((b) => b.textContent === "Start") as HTMLButtonElement;
    expect(start().disabled).toBe(false);
    advance(30);
    expect(start().disabled).toBe(false);
    const before = events().length;
    await h.click("Start");
    expect(events().length).toBe(before);
  });

  it("offers no notation snippets in a quiz proof", async () => {
    const l = log();
    l.addProblem({ id: "own-qp-1", label: "Proof quiz", tracks: ["number-theory"], level: 4, rating: 1900, kind: "proof", techniques: ["am-gm"] });
    l.add("packet.started", { packetId: "quiz-1", kind: "timed", problemIds: ["own-qp-1"] });
    h = await mount({ text: l.text(), content: graphContent(), hash: "#/quiz/quiz-1", now: "2026-12-21T18:20:00-08:00" });
    await h.click("Start");
    expect(h.root.querySelector(".proof")).not.toBeNull();
    expect(h.root.querySelector(".snippets")).toBeNull();
  });
});

describe("a session's 90 minutes in replay", () => {
  const six = (): string => {
    const l = log();
    const ids = [1, 2, 3, 4, 5, 6].map((n) => `own-s-${n}`);
    ids.forEach((id, i) => l.addProblem({ id, label: `Session ${i + 1}`, tracks: ["number-theory"], level: 4, rating: 1900, kind: "proof", techniques: [] }));
    l.add("packet.started", { packetId: "session-1", kind: "session", problemIds: ids });
    return l.text();
  };

  it("credits a problem left running for 80 minutes with 45 working minutes, in the replayed state, not only in a field", async () => {
    h = await mount({ text: six(), hash: "#/session/session-1" });
    await h.click("Start packet 1");
    advance(130);
    await h.go("#/today");
    await h.go("#/session/session-1");
    for (const n of [1, 2, 3]) await h.click("8", h.root.querySelector(`[aria-label="Grade for Session ${n}"]`) as HTMLElement);
    await h.click("Finish packet 1");
    const credited = Object.values(model.value!.loaded.state.attempts).map((a) => a.minutes ?? 0);
    expect(credited.reduce((a, b) => a + b, 0)).toBeCloseTo(90, 1);
  });

  it("stamps a pause taken after the cutoff at the cutoff and accepts no proof text after it", async () => {
    h = await mount({ text: six(), hash: "#/session/session-1" });
    await h.click("Start packet 1");
    const [a1] = Object.values(model.value!.loaded.state.attempts);
    await h.go(`#/problem/${a1!.id}`);
    advance(120);
    await h.click(/^Pause/);
    expect(model.value!.loaded.state.attempts[a1!.id]!.workedMs / 60_000).toBeCloseTo(90, 1);
    await h.go("#/today");
    await h.go(`#/problem/${a1!.id}`);
    expect(h.root.querySelector("textarea")).toBeNull();
  });
});

describe("a triage packet's planned time", () => {
  it("closes Start once the planned minutes are spent but keeps Finish the packet", async () => {
    const l = new Log("2026-12-07", 19);
    l.attempt("amc8-2007-1", { missType: "triage", outcome: "partial" });
    l.day("2026-12-08", 9);
    l.add("packet.started", { packetId: "timed-2026-12-08", kind: "timed", problemIds: ["amc8-2005-1", "amc8-2003-2"] });
    h = await mount({ text: l.text(), now: "2026-12-08T13:00:00-08:00", hash: "#/today" });
    const card = [...h.root.querySelectorAll("li.task")].find((li) => li.textContent?.includes("Timed packet"))!;
    expect(card.textContent).toContain("The planned time is spent");
    const starts = [...card.querySelectorAll("ul.list button")] as HTMLButtonElement[];
    expect(starts.length).toBe(2);
    expect(starts.every((b) => b.disabled)).toBe(true);
    expect([...card.querySelectorAll("button")].some((b) => b.textContent === "Finish the packet")).toBe(true);
  });

  it("refuses a Start pressed on a screen rendered before the planned time ran out", async () => {
    const l = new Log("2026-12-07", 19);
    l.attempt("amc8-2007-1", { missType: "triage", outcome: "partial" });
    l.day("2026-12-08", 9);
    l.add("packet.started", { packetId: "timed-2026-12-08", kind: "timed", problemIds: ["amc8-2005-1", "amc8-2003-2"] });
    h = await mount({ text: l.text(), now: "2026-12-08T09:20:00-08:00", hash: "#/today" });
    advance(300);
    const card = [...h.root.querySelectorAll("li.task")].find((li) => li.textContent?.includes("Timed packet"))!;
    await h.click("Start", card);
    expect(events().filter((e) => e.type === "attempt.started" && e.problemId === "amc8-2005-1")).toEqual([]);
  });

  it("stays reachable on the next day under its own id", async () => {
    const l = new Log("2026-12-07", 19);
    l.attempt("amc8-2007-1", { missType: "triage", outcome: "partial" });
    l.day("2026-12-08", 21);
    l.add("packet.started", { packetId: "timed-2026-12-08", kind: "timed", problemIds: ["amc8-2005-1", "amc8-2003-2"] });
    h = await mount({ text: l.text(), now: "2026-12-09T09:00:00-08:00", hash: "#/today" });
    expect(h.text()).toContain("Timed packet");
    await h.click("Finish the packet");
    expect(events().find((e) => e.type === "packet.finished")).toMatchObject({ packetId: "timed-2026-12-08" });
  });
});

describe("a proof too large to store", () => {
  it("is held on this device, says so, and a shorter save then reaches the log; a pending version is not called saved", async () => {
    const l = log();
    const id = l.add("attempt.started", { problemId: "chen-otis-22", mode: "learn" });
    h = await mount({ text: l.text(), hash: `#/problem/${id}` });
    h.store.failAppend = true;
    await h.type("Your proof", "Short proof.");
    await h.click(/^Save version/);
    expect(h.text()).toContain("kept on this device");
    h.store.failAppend = false;
    await (await import("../src/ui/model.ts")).retry();
    await flush();
    expect(h.text()).toContain("Version 1 saved.");
  });
});

describe("one next step for a missing prerequisite", () => {
  it("makes the graph name the lesson Today lists", async () => {
    h = await mount({ text: log().placeAt(2).text(), content: graphContent(), hash: "#/graph?node=smoothing" });
    const lesson = model.value!.plan.items.find((i) => i.kind === "lesson")!;
    expect(lesson.techniqueIds).toEqual(["am-gm"]);
    expect(h.text()).toContain("It is on Today's list");
    await h.click(/^Learn /);
    expect(location.hash).toBe("#/lesson/am-gm");
  });
});

// Intent (PUT-21 review of be4a8fd).

describe("an oversized proof", () => {
  const big = "x".repeat(950_000);
  it("is never shown as saved or kept in the replayed history, stays editable after Finish and a reopen, and a shorter save then lands", async () => {
    const l = log();
    const id = l.add("attempt.started", { problemId: "chen-otis-22", mode: "learn" });
    h = await mount({ text: l.text(), hash: `#/problem/${id}` });
    await h.type("Your proof", big);
    await h.click(/^Save version/);
    expect(h.text()).not.toMatch(/Version 1 (is kept|saved)/);
    expect(h.text()).toContain("too large");
    expect(h.store.text).not.toContain("xxxxxxxx");
    expect(model.value!.extras.drafts[id]).toBeUndefined();
    await h.click("8");
    await h.click("Finish attempt");
    expect(events().some((e) => e.type === "attempt.finished")).toBe(true);
    await h.go("#/today");
    await h.go(`#/problem/${id}`);
    const area = h.root.querySelector(".proof textarea") as HTMLTextAreaElement;
    expect(area.value.length).toBe(big.length);
    await h.type("Your proof", "A shorter proof.");
    await h.click(/^Save version/);
    expect(events().filter((e) => e.type === "proof.saved")).toMatchObject([{ attemptId: id, markdown: "A shorter proof." }]);
    expect(h.text()).toContain("Your saved proof");
    expect(h.text()).not.toContain("too large");
  });

  it("is not limited in the browser store, which has no body limit", async () => {
    const l = log();
    const id = l.add("attempt.started", { problemId: "chen-otis-22", mode: "learn" });
    h = await mount({ text: l.text(), hash: `#/problem/${id}` });
    (h.store as unknown as { kind: string }).kind = "browser";
    await h.type("Your proof", big);
    await h.click(/^Save version/);
    expect(events().filter((e) => e.type === "proof.saved")).toHaveLength(1);
  });
});

describe("a stale session control", () => {
  const six = (): string => {
    const l = log();
    const ids = [1, 2, 3, 4, 5, 6].map((n) => `own-s-${n}`);
    ids.forEach((id, i) => l.addProblem({ id, label: `Session ${i + 1}`, tracks: ["number-theory"], level: 4, rating: 1900, kind: "proof", techniques: [] }));
    l.add("packet.started", { packetId: "session-1", kind: "session", problemIds: ids });
    return l.text();
  };

  it("records no switch after minute 45 when Work on this is pressed before the screen's next tick", async () => {
    h = await mount({ text: six(), hash: "#/session/session-1" });
    await h.click("Start packet 1");
    advance(100);
    const work = [...h.root.querySelectorAll("button")].filter((b) => b.textContent === "Work on this" && !(b as HTMLButtonElement).disabled);
    expect(work.length).toBeGreaterThan(0);
    const before = events().length;
    await (await import("preact/test-utils")).act(async () => { (work[0] as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await flush();
    expect(events().length).toBe(before);
  });

  it("grades after the cutoff with the true finish time, 90 credited minutes, and nothing flagged as not applied", async () => {
    h = await mount({ text: six(), hash: "#/session/session-1" });
    await h.click("Start packet 1");
    advance(130);
    await h.go("#/today");
    await h.go("#/session/session-1");
    for (const n of [1, 2, 3]) await h.click("8", h.root.querySelector(`[aria-label="Grade for Session ${n}"]`) as HTMLElement);
    await h.click("Finish packet 1");
    const st = model.value!.loaded.state;
    expect(st.issues).toEqual([]);
    const finished = events().filter((e) => e.type === "attempt.finished");
    expect(finished.every((e) => e.at === "2026-12-21T21:10:00-08:00")).toBe(true);
    expect(Object.values(st.attempts).reduce((n, a) => n + (a.minutes ?? 0), 0)).toBeCloseTo(90, 1);
  });

  it("stops the problem screen's clock at the cutoff", async () => {
    h = await mount({ text: six(), hash: "#/session/session-1" });
    await h.click("Start packet 1");
    const [a1] = Object.values(model.value!.loaded.state.attempts);
    advance(120);
    await h.go(`#/problem/${a1!.id}`);
    expect(h.root.querySelector('[aria-label="Working time"]')?.textContent).toBe("90:00");
  });
});

describe("a triage problem begun in time and finished late", () => {
  it("carries the packet to the problem screen and is not marked done on Today once the planned time has passed", async () => {
    const l = new Log("2026-12-07", 19);
    l.attempt("amc8-2007-1", { missType: "triage", outcome: "partial" });
    l.day("2026-12-08", 9);
    l.add("packet.started", { packetId: "timed-2026-12-08", kind: "timed", problemIds: ["amc8-2005-1", "amc8-2003-2"] });
    h = await mount({ text: l.text(), now: "2026-12-08T09:20:00-08:00", hash: "#/today" });
    const card = (): Element => [...h!.root.querySelectorAll("li.task")].find((li) => li.textContent?.includes("Timed packet"))!;
    await h.click("Start", card());
    expect(location.hash).toContain("problem/timed-2026-12-08-");
    expect(h.text()).toContain("Triage packet:");
    advance(300);
    await h.click("I solved it");
    await h.type("Answer", "x");
    const id = Object.keys(model.value!.loaded.state.attempts).at(-1)!;
    const evs = await import("../src/ui/model.ts");
    await evs.act([evs.makeEvent("attempt.finished", { attemptId: id, outcome: "partial", minutes: 1, missType: "execution" })]);
    await h.go("#/today");
    expect([...card().querySelectorAll("ul.list small")].map((x) => x.textContent)).toEqual(["finished after the packet's time"]);
  });
});

describe("the graph opens what Today's planned item opens", () => {
  const item = (kind: string, extra: Record<string, unknown>) => ({ kind, minutes: 15, reason: { code: "miss-response", expected: null, track: null, detail: "" }, ...extra });
  const base = async (): Promise<{ state: import("../src/state.ts").State; plan: import("../src/plan.ts").TodayPlan }> => {
    h = await mount({ text: log().placeAt(2).text(), content: graphContent(), hash: "#/graph?node=smoothing" });
    return { state: model.value!.loaded.state, plan: model.value!.plan };
  };

  it("starts the problem of a planned knowledge exercise, as Today does", async () => {
    const { state, plan } = await base();
    const step = nextStep(state, "smoothing", { ...plan, items: [item("knowledge", { techniqueIds: ["am-gm"], problemId: "own-fx-1" })] as never });
    expect(step).toMatchObject({ startProblem: "own-fx-1" });
    expect(step.to).toBeUndefined();
  });

  it("names a planned review of a prerequisite that is already mastered", async () => {
    const { state, plan } = await base();
    const mastered = { ...state, skills: { ...state.skills, "am-gm": { ...state.skills["am-gm"]!, status: "mastered" as const } } };
    const step = nextStep(mastered, "smoothing", { ...plan, items: [item("skill-review", { techniqueIds: ["am-gm"] })] as never });
    expect(step).toMatchObject({ to: "review" });
  });

  it("offers Review for a mastered technique the plan reviews early, before its due day", async () => {
    const { state, plan } = await base();
    const mastered = { ...state, skills: { ...state.skills, "am-gm": { ...state.skills["am-gm"]!, status: "mastered" as const, dueDay: "2099-01-01" } } };
    expect(nextStep(mastered, "am-gm", { ...plan, items: [item("skill-review", { techniqueIds: ["am-gm"] })] as never })).toMatchObject({ to: "review" });
    expect(nextStep(mastered, "am-gm", { ...plan, items: [] }).to).toBeUndefined();
  });
});

// Intent (PUT-21 review of 08b2666).

describe("an entry too large for the server", () => {
  const big = "x".repeat(950_000);
  it("keeps the journal form open with its text, writes nothing, and saves a shorter entry", async () => {
    const l = log();
    const id = l.add("attempt.started", { problemId: "amc8-2005-1", mode: "learn" });
    l.add("attempt.finished", { attemptId: id, outcome: "solved", minutes: 5 });
    h = await mount({ text: l.text(), hash: `#/journal/${id}` });
    await h.type("First move", big);
    await h.click("Save journal");
    expect(location.hash).toBe(`#/journal/${id}`);
    expect(h.text()).toContain("too large");
    expect((h.root.querySelector("input") as HTMLInputElement).value.length).toBe(big.length);
    expect(events().some((e) => e.type === "journal.saved")).toBe(false);
    await h.type("First move", "Try small cases.");
    await h.click("Save journal");
    expect(events().filter((e) => e.type === "journal.saved")).toMatchObject([{ attemptId: id, firstMove: "Try small cases." }]);
    expect(location.hash).toBe("#/today");
  });

  it("keeps an attempt open when its finish line is too large, so the attempt is not lost", async () => {
    const l = log();
    l.addProblem({ id: "own-sol-1", label: "With solution", tracks: ["algebra"], level: 1, rating: 1200, answer: "1", techniques: ["am-gm"], solutionUrl: "https://example.org/s" });
    const id = l.add("attempt.started", { problemId: "own-sol-1", mode: "learn" });
    h = await mount({ text: l.text(), content: graphContent(), hash: `#/problem/${id}` });
    await h.click("I made partial progress");
    await h.type("Where are you stuck", big);
    await h.click("Finish attempt");
    expect(location.hash).toBe(`#/problem/${id}`);
    expect(events().some((e) => e.type === "attempt.finished")).toBe(false);
    expect(model.value!.loaded.state.attempts[id]!.finishedAt).toBeUndefined();
  });
});

describe("a quiz proof that was too large to store", () => {
  it("reopens its recovery editor without notation snippets or an earlier attempt's proof while the quiz is open", async () => {
    const l = log();
    l.addProblem({ id: "own-qp-1", label: "Proof quiz", tracks: ["number-theory"], level: 4, rating: 1900, kind: "proof", techniques: ["am-gm"] });
    l.add("packet.started", { packetId: "quiz-1", kind: "timed", problemIds: ["own-qp-1"] });
    h = await mount({ text: l.text(), content: graphContent(), hash: "#/quiz/quiz-1", now: "2026-12-21T18:20:00-08:00" });
    await h.click("Start");
    await h.type("Your proof", "y".repeat(950_000));
    await h.click(/^Save version/);
    await h.click("8");
    await h.click("Finish attempt");
    const id = Object.keys(model.value!.loaded.state.attempts).at(-1)!;
    await h.go(`#/problem/${id}`);
    expect(h.root.querySelector(".proof textarea")).not.toBeNull();
    expect(h.root.querySelector(".snippets")).toBeNull();
  });
});

describe("a triage packet counts only its own work", () => {
  const packet = (): Log => {
    const l = new Log("2026-12-07", 19);
    l.attempt("amc8-2007-1", { missType: "triage", outcome: "partial" });
    l.day("2026-12-08", 9);
    l.add("packet.started", { packetId: "timed-2026-12-08", kind: "timed", problemIds: ["amc8-2005-1", "amc8-2003-2"] });
    return l;
  };
  const card = (): Element => [...h!.root.querySelectorAll("li.task")].find((li) => li.textContent?.includes("Timed packet"))!;
  const marks = (): (string | null)[] => [...card().querySelectorAll("ul.list small")].map((x) => x.textContent);

  it("does not mark a packet problem done for ordinary practice begun from elsewhere in the same minutes", async () => {
    const l = packet();
    const id = l.add("attempt.started", { problemId: "amc8-2005-1", mode: "learn" });
    l.add("attempt.finished", { attemptId: id, outcome: "solved", minutes: 2 });
    h = await mount({ text: l.text(), now: "2026-12-08T09:20:00-08:00", hash: "#/today" });
    expect(marks()).toEqual([]);
  });

  it("marks done the packet's own attempt finished within its planned time", async () => {
    h = await mount({ text: packet().text(), now: "2026-12-08T09:02:00-08:00", hash: "#/today" });
    await h.click("Start", card());
    const id = Object.keys(model.value!.loaded.state.attempts).at(-1)!;
    expect(id.startsWith("timed-2026-12-08-")).toBe(true);
    advance(3);
    const m = await import("../src/ui/model.ts");
    await m.act([m.makeEvent("attempt.finished", { attemptId: id, outcome: "solved", minutes: 3 })]);
    await h.go("#/today");
    expect(marks()).toEqual(["done"]);
  });
});

describe("the graph opens the lesson Today opens for a multi-technique follow-up", () => {
  it("opens the item's first technique even when a later one is the node's prerequisite", async () => {
    h = await mount({ text: log().placeAt(2).text(), content: graphContent(), hash: "#/graph?node=smoothing" });
    const { state, plan } = { state: model.value!.loaded.state, plan: model.value!.plan };
    const it = { kind: "knowledge", minutes: 15, reason: { code: "miss-response", expected: null, track: null, detail: "" }, techniqueIds: ["cauchy", "am-gm"] };
    const step = nextStep(state, "smoothing", { ...plan, items: [it] as never });
    expect(step.to).toBe("lesson/cauchy");
  });
});

// Intent (PUT-24's review of PUT-4's content): the placement packet is the content's checked set, and the bridge tracks keep practice after it.

describe("the placement packet", () => {
  // Source: PUT-30's review: without a checked placement set, the generated pool offers only problems still in practice.
  it("builds its fallback pool from offerable problems, leaving out a withheld one", async () => {
    const { pickPlacement } = await import("../src/ui/screens/placement.tsx");
    const l = log();
    l.addProblem({ id: "own-w-1", label: "Withheld", tracks: ["algebra"], level: 1, rating: 930, answer: "1", techniques: [], withheld: true });
    l.addProblem({ id: "own-w-2", label: "Offered", tracks: ["algebra"], level: 1, rating: 940, answer: "1", techniques: [] });
    const g = graphContent();
    h = await mount({ text: l.text(), content: { ...g, roadmap: { ...g.roadmap, placement: [] } }, hash: "#/today" });
    const picked = pickPlacement(model.value!.loaded.state);
    expect(picked).toContain("own-w-2");
    expect(picked).not.toContain("own-w-1");
  });


  it("is the roadmap's checked placement set, and analysis and linear algebra keep unused practice after it", async () => {
    const { pickPlacement } = await import("../src/ui/screens/placement.tsx");
    const { bundledContent } = await import("../src/bundledContent.ts");
    h = await mount({ text: "", hash: "#/today" });
    const state = model.value!.loaded.state;
    const checked = bundledContent().roadmap.placement;
    expect(checked.length).toBe(12);
    expect(pickPlacement(state)).toEqual(checked);
    for (const track of ["analysis", "linear-algebra"]) {
      const left = Object.values(state.catalog).filter((p) => p.tracks[0] === track && !checked.includes(p.id));
      expect(left.length).toBeGreaterThanOrEqual(20);
    }
  });
});

// Source: the captain's strict-grading ruling (PUT-39, PUT-41): proof grades are 0, 1, 2, 8, 9 or 10, and the grade sets the outcome.
describe("grading a written proof on the problem screen", () => {
  const open = async (): Promise<string> => {
    const l = log();
    l.addProblem({ id: "own-gp-1", label: "Graded proof", tracks: ["number-theory"], level: 4, rating: 1900, kind: "proof", techniques: ["am-gm"] });
    const id = l.add("attempt.started", { problemId: "own-gp-1", mode: "learn" });
    h = await mount({ text: l.text(), content: graphContent(), hash: `#/problem/${id}` });
    return id;
  };
  const chips = (): string[] => [...(h!.root.querySelector('[aria-label="Self-grade"]')!.querySelectorAll("button.chip"))].map((b) => b.textContent ?? "");
  const choose = async (value: string): Promise<void> => {
    const sel = h!.root.querySelector("select") as HTMLSelectElement;
    sel.value = value;
    await act(async () => void sel.dispatchEvent(new Event("change", { bubbles: true })));
  };
  const finished = (): Record<string, unknown> | undefined => events().findLast((e) => e.type === "attempt.finished") as Record<string, unknown> | undefined;

  it("offers only 0, 1, 2, 8, 9 and 10 and no separate outcome choice, and asks what went wrong only after a low grade", async () => {
    await open();
    expect(chips()).toEqual(["0", "1", "2", "8", "9", "10"]);
    const labels = [...h!.root.querySelectorAll("label.choice")].map((l) => l.textContent?.trim());
    expect(labels).toEqual(["I wrote the proof and graded it", "I read the solution", "Park it for a week"]);
    expect(h!.root.querySelector("select")).toBeNull();
    await h!.click("2");
    expect(h!.root.querySelector("select")).not.toBeNull();
    await choose("execution");
    await h!.click("Finish attempt");
    expect([finished()?.outcome, finished()?.selfGrade]).toEqual(["partial", 2]);
  });

  it("records a grade of 9 as solved without asking what went wrong", async () => {
    await open();
    await h!.click("9");
    expect(h!.root.querySelector("select")).toBeNull();
    await h!.click("Finish attempt");
    expect([finished()?.outcome, finished()?.selfGrade]).toEqual(["solved", 9]);
  });

  it("scores a low-grade exam proof by its grade alone, with no miss diagnosis asked", async () => {
    const l = log().placeAt(8, ["algebra", "number-theory", "combinatorics", "geometry", "analysis", "linear-algebra"]);
    const c = graphContent();
    const paper = c.exams.find((x) => x.hat === "kage")!;
    const pid = paper.problemIds[0]!;
    expect(c.problems.find((x) => x.id === pid)?.kind).toBe("proof");
    l.add("packet.started", { packetId: "exam-1", kind: "exam", hat: "kage", paperId: paper.id, problemIds: paper.problemIds });
    const id = l.add("attempt.started", { problemId: pid, mode: "exam" });
    h = await mount({ text: l.text(), content: c, hash: `#/problem/${id}`, now: "2026-12-21T19:40:00-08:00" });
    expect([...h.root.querySelector('[aria-label="Self-grade"]')!.querySelectorAll("button.chip")].map((b) => b.textContent)).toEqual(["0", "1", "2", "8", "9", "10"]);
    await h.click("2");
    expect(h.root.querySelector("select")).toBeNull();
    await h.click("Finish attempt");
    expect([finished()?.outcome, finished()?.selfGrade]).toEqual(["partial", 2]);
    expect(model.value!.loaded.state.attempts[id]!.score).toBeCloseTo(0.2);
  });
});
