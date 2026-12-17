// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { OUTBOX_KEY, sendIssue, load, outboxKey, retry } from "../src/ui/model.ts";
import { advance, flush, mount, model, unsaved, type Harness } from "./ui.ts";
import { graphContent } from "./graphContent.ts";
import { Log } from "./helpers.ts";
import { plan } from "../src/plan.ts";

// Intent (PUT-5 Tests): browser journeys that each check the exact events appended: start, hint, finish and journal; a
// lesson mastered after two correct in a row; a quiz miss producing a review the next day; a session appending
// packet.finished once, after packet 2; a LaTeX drill passing on an equivalent spelling and failing on a wrong one; and
// the outage journey, where an event is sent exactly once after the server returns.

let h: Harness | undefined;
afterEach(() => {
  h?.unmount();
  h = undefined;
});

const types = (store: { events(): { type: string }[] }): string[] => store.events().map((e) => e.type);
const log = (): Log => new Log("2026-12-21", 18);

/** A fixed-time attempt on a problem with hints, left open so a screen can continue it. */
function withOpenAttempt(): { text: string; attemptId: string } {
  const l = log();
  l.addProblem({ id: "own-j-1", label: "Journey problem", tracks: ["algebra"], level: 1, rating: 1200, answer: "42", hints: ["First hint", "Second hint", "Third hint"], techniques: [] });
  const attemptId = l.add("attempt.started", { problemId: "own-j-1", mode: "learn" });
  return { text: l.text(), attemptId };
}

describe("start, hint, finish and journal", () => {
  it("starts the first planned problem with exactly one attempt.started and opens it with its hints still locked", async () => {
    // A beginner starts at 1000 on the shipped catalog; every level 1 prior is at least 1000, so the first task is the easy AMC 8 start.
    const l = log().settings({ experience: "none" });
    h = await mount({ text: l.text(), hash: "#/today" });
    // Today starts whichever task the plan lists first; the attempt it opens is the one on screen.
    const item = model.value!.plan.items[0]!;
    expect(item).toMatchObject({ kind: "frontier", reason: { code: "easy-start" } });
    await h.click("Start");
    expect(h.store.events().slice(1).map((e) => ({ type: e.type, problemId: e.problemId, mode: e.mode }))).toEqual([{ type: "attempt.started", problemId: item.problemId, mode: "learn" }]);
    expect(location.hash).toMatch(/^#\/problem\//);
    expect(h.text()).toContain("Hints open after 10 working minutes");
    // The learner's way to the problem is its source link: Loh's page for that AMC 8 sitting and number, rendered on the screen.
    const where = model.value!.loaded.state.catalog[item.problemId!]!.where;
    expect(where).toMatch(/^https:\/\/live\.poshenloh\.com\/past-contests\/amc8\/\d{4}\/problem\/\d+$/);
    expect(h.root.querySelector(`a[href="${where}"]`)).not.toBeNull();
  });

  it("walks a started problem to its journal", async () => {
    const { text, attemptId } = withOpenAttempt();
    h = await mount({ text, now: "2026-12-21T18:00:00-08:00", hash: `#/problem/${attemptId}` });
    // 5 minutes in: the first hint is not open yet and clicking it records nothing.
    advance(5);
    await flush();
    const before = h.store.events().length;
    const hintButton = [...h.root.querySelectorAll("button")].find((b) => b.textContent?.startsWith("H1")) as HTMLButtonElement;
    expect(hintButton.disabled).toBe(true);
    expect(h.store.events().length).toBe(before);
    // 6 more minutes: 11 working minutes, past the unlock at 10.
    advance(6);
    await h.go(`#/problem/${attemptId}`);
    await h.click(/^H1/);
    expect(h.text()).toContain("First hint");
    await h.type("Answer", "41");
    await h.click("Check");
    expect(h.text()).toContain("Not yet");
    expect(types(h.store)).not.toContain("attempt.finished");
    await h.type("Answer", "42");
    await h.click("Check");
    expect(h.text()).toContain("Correct.");
    await h.click("Finish attempt");
    await h.type("First move", "Multiply");
    await h.type("Explain it", "Six sevens are forty-two.");
    await h.click("Save journal");
    expect(h.store.events().slice(-4).map((e) => e.type)).toEqual(["attempt.started", "hint.revealed", "attempt.finished", "journal.saved"]);
    const done = h.store.events().find((e) => e.type === "attempt.finished")!;
    expect(done).toMatchObject({ attemptId, outcome: "solved", minutes: 11 });
    expect(h.store.events().find((e) => e.type === "hint.revealed")).toMatchObject({ attemptId, level: 1 });
    expect(h.store.events().find((e) => e.type === "journal.saved")).toMatchObject({ attemptId, firstMove: "Multiply", explainIt: "Six sevens are forty-two." });
    expect(model.value!.loaded.state.attempts[attemptId]).toMatchObject({ outcome: "solved", hints: 1 });
    expect(model.value!.loaded.state.attempts[attemptId]?.journalAt).toBeDefined();
    expect(location.hash).toBe("#/today");
  });

  it("does not let an answer problem be marked solved before the answer checks out", async () => {
    const { text, attemptId } = withOpenAttempt();
    h = await mount({ text, hash: `#/problem/${attemptId}` });
    const finish = [...h.root.querySelectorAll("button")].find((b) => b.textContent === "Finish attempt") as HTMLButtonElement;
    expect(finish.disabled).toBe(true);
  });
});

describe("a lesson", () => {
  it("masters a technique after two correct in a row, with the exact events", async () => {
    h = await mount({ text: log().placeAt(2).text(), content: graphContent(), hash: "#/lesson/am-gm" });
    expect(h.text()).toContain("Worked example:");
    // Source: PUT-23, "each technique gets a teaching link and a worked-example link": both open from the lesson, each under its own label.
    const root = h.root;
    const link = (label: string) => [...root.querySelectorAll("li")].find((li) => li.textContent?.startsWith(label))?.querySelector("a")?.getAttribute("href");
    expect(link("Read:")).toBe("https://web.evanchen.cc/handouts/Ineq/en.pdf");
    expect(link("Worked example:")).toBe("https://putnam.math.northwestern.edu/training_problems-2023.pdf");
    for (const [n, answer] of [["1", "2"], ["2", "4"]] as const) {
      await h.click(`Start practice problem ${n}`);
      await h.type("Answer", answer);
      await h.click("Check");
      await h.click("Finish attempt");
      expect(location.hash).toBe("#/lesson/am-gm");
    }
    const lesson = h.store.events().filter((e) => e.type === "attempt.started" && e.mode === "learn" && e.problemId !== undefined && String(e.problemId).startsWith("own-fx-"));
    expect(lesson.map((e) => e.problemId)).toEqual(["own-fx-1", "own-fx-2"]);
    expect(types(h.store).slice(-4)).toEqual(["attempt.started", "attempt.finished", "attempt.started", "attempt.finished"]);
    expect(model.value!.loaded.state.skills["am-gm"]).toMatchObject({ status: "mastered", streak: 2 });
    expect(h.text()).toContain("Mastered.");
  });
});

describe("a quiz", () => {
  it("records a miss as a review due the next day and lists the technique as missed", async () => {
    const l = log();
    const ids = ["own-q-1", "own-q-2", "own-q-3", "own-q-4"];
    ids.forEach((id, i) => l.addProblem({ id, label: `Quiz ${i + 1}`, tracks: ["algebra"], level: 1, rating: 1200, answer: "1", techniques: ["am-gm"] }));
    l.add("packet.started", { packetId: "quiz-1", kind: "timed", problemIds: ids });
    h = await mount({ text: l.text(), content: graphContent(), hash: "#/quiz/quiz-1", now: "2026-12-21T18:05:00-08:00" });
    for (let i = 0; i < 4; i++) {
      await h.click(/^(Start|Continue)$/);
      if (i < 3) {
        await h.type("Answer", "1");
        await h.click("Check");
      } else {
        await h.click("I made partial progress");
        await h.type("What kind of miss was it?", "knowledge");
      }
      await h.click("Finish attempt");
      expect(location.hash).toBe("#/quiz/quiz-1");
    }
    await h.click(/^Finish quiz/);
    expect(types(h.store).filter((t) => t === "packet.finished")).toEqual(["packet.finished"]);
    const state = model.value!.loaded.state;
    expect(state.quizzes[0]?.results).toEqual([{ techniqueId: "am-gm", passed: false }]);
    expect(state.followups.find((f) => f.kind === "quiz-miss")).toMatchObject({ techniqueIds: ["am-gm"], dueDay: "2026-12-22" });
    expect(h.text()).toContain("missed");
    expect(h.text()).toContain("come back as reviews tomorrow");
    const tomorrow = plan(state, "2026-12-22");
    // The missed technique returns as the first thing tomorrow, as a review the learner can open.
    expect(tomorrow.items[0]).toMatchObject({ kind: "skill-review", techniqueIds: ["am-gm"] });
  });
});

describe("the weekly session", () => {
  const six = (): { text: string; ids: string[] } => {
    const l = log();
    const ids = [1, 2, 3, 4, 5, 6].map((n) => `own-s-${n}`);
    ids.forEach((id, i) => l.addProblem({ id, label: `Session ${i + 1}`, tracks: ["number-theory"], level: 4, rating: 1900, kind: "proof", techniques: [] }));
    l.add("packet.started", { packetId: "session-1", kind: "session", problemIds: ids });
    return { text: l.text(), ids };
  };

  /** Clicks one problem's grade chip inside its own group. */
  const grade = async (label: string, value: string): Promise<void> => {
    const group = h!.root.querySelector(`[aria-label="Grade for ${label}"]`) as HTMLElement;
    await h!.click(value, group);
  };

  it("grades each problem on its own, sums the packets out of 30 and the session out of 60, and appends packet.finished once", async () => {
    const { text } = six();
    h = await mount({ text, hash: "#/session/session-1" });
    await h.click("Start packet 1");
    expect(types(h.store).slice(-5)).toEqual(["attempt.started", "attempt.started", "attempt.started", "attempt.paused", "attempt.paused"]);
    advance(30);
    await flush();
    const group = h.root.querySelector('[aria-label="Grade for Session 1"]') as HTMLElement;
    expect([...group.querySelectorAll("button.chip")].map((b) => b.textContent)).toEqual(["0", "1", "2", "8", "9", "10"]);
    for (const [label, g] of [["Session 1", "9"], ["Session 2", "2"], ["Session 3", "8"]] as const) await grade(label, g);
    await h.click("Finish packet 1");
    await h.click("Start packet 2");
    advance(20);
    await flush();
    for (const [label, g] of [["Session 4", "10"], ["Session 5", "1"], ["Session 6", "0"]] as const) await grade(label, g);
    await h.click("Finish packet 2 and the session");
    const finishes = h.store.events().filter((e) => e.type === "attempt.finished");
    expect(finishes.map((e) => [e.outcome, e.selfGrade, e.minutes])).toEqual([["solved", 9, 30], ["partial", 2, 0], ["solved", 8, 0], ["solved", 10, 20], ["partial", 1, 0], ["partial", 0, 0]]);
    const done = h.store.events().filter((e) => e.type === "packet.finished");
    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({ packetId: "session-1", minutes: 50 });
    expect(h.text()).toContain("Session finished");
    expect(h.text()).toContain("Packet 1: 19 of 30");
    expect(h.text()).toContain("Packet 2: 11 of 30");
    expect(h.text()).toContain("Session: 30 of 60");
    expect(h.text().match(/Hints and solution/g)).toHaveLength(6);
    expect([...h.root.querySelectorAll("button")].map((b) => b.textContent)).not.toContain("Finish session");
  });

  it("will not finish a packet until every problem has its own grade", async () => {
    const { text } = six();
    h = await mount({ text, hash: "#/session/session-1" });
    await h.click("Start packet 1");
    await grade("Session 1", "9");
    const finish = [...h.root.querySelectorAll("button")].find((b) => b.textContent === "Finish packet 1") as HTMLButtonElement;
    expect(finish.disabled).toBe(true);
  });

  it("resumes after a reload mid-session and still appends packet.finished once", async () => {
    const { text } = six();
    h = await mount({ text, hash: "#/session/session-1" });
    await h.click("Start packet 1");
    for (const n of [1, 2, 3]) await grade(`Session ${n}`, "8");
    await h.click("Finish packet 1");
    await h.click("Start packet 2");
    // A new page load reads the same log and continues at packet 2.
    const saved = h.store.text;
    h.unmount();
    h = await mount({ text: saved, hash: "#/session/session-1" });
    expect(h.text()).toContain("Packet 2 of 2");
    for (const n of [4, 5, 6]) await grade(`Session ${n}`, "8");
    await h.click("Finish packet 2 and the session");
    expect(h.store.events().filter((e) => e.type === "packet.finished")).toHaveLength(1);
    expect(h.store.events().filter((e) => e.type === "attempt.finished")).toHaveLength(6);
  });
});

describe("a LaTeX drill", () => {
  const target = (): string => (h!.root.querySelector('[aria-label="Target"]') as HTMLElement).innerHTML;

  it("walks the scaffold: a worked example, then a template, then the whole expression, and fails a wrong spelling", async () => {
    h = await mount({ text: "", hash: "#/latex?drill=fractions-powers" });
    // First try: the example's own typing, \frac{x^{2}+1}{2x}, spelled differently.
    expect(h.text()).toContain("A worked example");
    const shown = target();
    await h.type("Your LaTeX", "\\frac{x^2+1}{2 x}");
    await h.click("Check");
    expect(h.text()).toContain("Correct: that renders the same expression.");
    // Checking must not swap the expression the feedback is about.
    expect(target()).toBe(shown);
    await h.click("Next");
    // Second try: a template for \sqrt{a^{2}+b^{2}} with one blank; a right fill counts as the first correct answer.
    expect(h.text()).toContain("Fill the blank in the template.");
    await h.type("What goes in the blank?", "a^2+b^2");
    await h.click("Check");
    await h.click("Next");
    // Third try: the whole expression 2^{n+1}-1; a different one fails.
    expect(h.text()).toContain("Type the whole expression from its picture.");
    await h.type("Your LaTeX", "2^{n+1}+1");
    await h.click("Check");
    expect(h.text()).toContain("Not the same expression");
    expect(h.store.events().map((e) => [e.type, e.drillId, e.correct, e.example])).toEqual([
      ["latex.drilled", "fractions-powers", true, true],
      ["latex.drilled", "fractions-powers", true, undefined],
      ["latex.drilled", "fractions-powers", false, undefined],
    ]);
    // The example copy is not a correct answer toward mastery: one real correct answer so far, then a miss.
    expect(model.value!.drills["fractions-powers"]).toMatchObject({ tries: 3, correct: 1, streak: 0, mastered: false });
  });

  it("does not open a drill from a deep link while the drills it builds on are not mastered", async () => {
    h = await mount({ text: "", hash: "#/latex?drill=sums-products" });
    expect(h.root.querySelector(".drill")).toBeNull();
    expect(h.text()).toContain("Needs Fractions and powers first");
  });

  it("shows a syntax error inline without blocking the Check button", async () => {
    h = await mount({ text: "", hash: "#/latex?drill=fractions-powers" });
    await h.type("Your LaTeX", "\\frac{x^{2}+1}{2x");
    expect(h.text()).toContain("1 opening brace is not closed.");
    const check = [...h.root.querySelectorAll("button")].find((b) => b.textContent === "Check") as HTMLButtonElement;
    expect(check.disabled).toBe(false);
  });
});

describe("the outage", () => {
  const idea = (store: { events(): { type: string }[] }): number => store.events().filter((e) => e.type === "idea.marked").length;

  it("shows Not saved yet, keeps the event in the outbox, and sends it exactly once when the retry finds the server back", async () => {
    const { text, attemptId } = withOpenAttempt();
    h = await mount({ text, hash: `#/problem/${attemptId}` });
    h.store.down = true;
    await h.click(/^Mark first idea/);
    expect(unsaved.value).toBe(1);
    expect(h.text()).toContain("Not saved yet: 1 event waiting");
    expect(JSON.parse(localStorage.getItem(outboxKey()) ?? "[]")).toHaveLength(1);
    expect(idea(h.store)).toBe(0);
    // A local server restart fires no browser event; the timer's retry is what finds it.
    h.store.down = false;
    await retry();
    await retry();
    expect(idea(h.store)).toBe(1);
    expect(localStorage.getItem(outboxKey())).toBeNull();
    expect(unsaved.value).toBe(0);
  });

  it("writes an event to the outbox before the request answers, so closing mid-request loses nothing", async () => {
    const { text, attemptId } = withOpenAttempt();
    h = await mount({ text, hash: `#/problem/${attemptId}` });
    let release!: () => void;
    h.store.hold = new Promise<void>((r) => (release = r));
    const clicking = h.click(/^Mark first idea/);
    await flush();
    expect(JSON.parse(localStorage.getItem(outboxKey()) ?? "[]")).toHaveLength(1);
    expect(idea(h.store)).toBe(0);
    h.store.hold = undefined;
    release();
    await clicking;
    await flush();
    expect(idea(h.store)).toBe(1);
    expect(localStorage.getItem(outboxKey())).toBeNull();
  });

  it("keeps two events made during an outage in order and sends each once", async () => {
    const { text, attemptId } = withOpenAttempt();
    h = await mount({ text, hash: `#/problem/${attemptId}` });
    h.store.down = true;
    await h.click(/^Mark first idea/);
    await h.click(/^Pause/);
    expect(unsaved.value).toBe(2);
    h.store.down = false;
    await retry();
    expect(types(h.store).slice(-2)).toEqual(["idea.marked", "attempt.paused"]);
    expect(unsaved.value).toBe(0);
  });

  it("does not send a waiting event again when a reload finds the server already holds it", async () => {
    const { text, attemptId } = withOpenAttempt();
    h = await mount({ text, hash: `#/problem/${attemptId}` });
    await h.click(/^Mark first idea/);
    const stored = h.store.events().find((e) => e.type === "idea.marked")!;
    localStorage.setItem(outboxKey(), JSON.stringify([JSON.stringify(stored)]));
    await load();
    expect(idea(h.store)).toBe(1);
    expect(localStorage.getItem(outboxKey())).toBeNull();
  });

  it("keeps a waiting event through a reload that reads it back while writes still fail, and clears it only once a send is acknowledged", async () => {
    const { text, attemptId } = withOpenAttempt();
    h = await mount({ text, hash: `#/problem/${attemptId}` });
    h.store.failAppend = true;
    await h.click(/^Mark first idea/);
    // The bytes came back readable although the write was not acknowledged.
    h.store.text += `${JSON.parse(localStorage.getItem(outboxKey())!)[0]}\n`;
    await load();
    expect(JSON.parse(localStorage.getItem(outboxKey())!)).toHaveLength(1);
    h.store.failAppend = false;
    await retry();
    expect(localStorage.getItem(outboxKey())).toBeNull();
    expect(idea(h.store)).toBe(1);
  });

  it("sends a queue larger than the server's body limit in ordered batches and takes a single event that can never fit out of the queue, with a notice and without blocking the rest, for that can never fit", async () => {
    const { text, attemptId } = withOpenAttempt();
    h = await mount({ text, hash: `#/problem/${attemptId}` });
    const mk = (id: string, pad: number): string => JSON.stringify({ v: 1, id, at: "2026-12-21T18:30:00-08:00", type: "idea.marked", attemptId, pad: "x".repeat(pad) });
    h.store.down = true;
    localStorage.setItem(outboxKey(), JSON.stringify([mk("e-a", 400_000), mk("e-b", 400_000), mk("e-c", 400_000), mk("e-huge", 950_000), mk("e-d", 10)]));
    h.store.down = false;
    await retry();
    expect(h.store.events().map((e) => e.id).filter((i) => i.startsWith("e-"))).toEqual(["e-a", "e-b", "e-c", "e-d"]);
    expect(localStorage.getItem(outboxKey())).toBeNull();
    expect(h.store.text).not.toContain("e-huge");
    expect(sendIssue.value).toContain("too large");
  });

  it("never sends the browser store's pending events into the file server's history", async () => {
    const { text } = withOpenAttempt();
    h = await mount({ text, hash: "#/today" });
    const foreign = JSON.stringify({ v: 1, id: "e-foreign", at: "2026-12-21T18:30:00-08:00", type: "idea.marked", attemptId: "nothing" });
    localStorage.setItem(`${OUTBOX_KEY}.browser`, JSON.stringify([foreign]));
    await load();
    expect(h.store.text).not.toContain("e-foreign");
    expect(localStorage.getItem(`${OUTBOX_KEY}.browser`)).toContain("e-foreign");
  });

  it("starts a pending line on its own line when the stored log lost its final newline", async () => {
    const { text, attemptId } = withOpenAttempt();
    h = await mount({ text: text.replace(/\n$/, ""), hash: "#/today" });
    h.store.down = true;
    await load();
    h.store.down = false;
    const pending = JSON.stringify({ v: 1, id: "e-wait", at: "2026-12-21T18:40:00-08:00", type: "idea.marked", attemptId });
    localStorage.setItem(outboxKey(), JSON.stringify([pending]));
    await load();
    expect(model.value!.loaded.state.attempts[attemptId]?.firstIdeaMinutes).toBeDefined();
    expect(model.value!.loaded.logIssues).toEqual([]);
  });

  it("shows an error and nothing else when the server is down on load, then loads by itself when it returns", async () => {
    const { text } = withOpenAttempt();
    h = await mount({ text, hash: "#/today" });
    h.store.down = true;
    await load();
    expect(h.text()).toContain("Cannot read progress");
    h.store.down = false;
    await retry();
    expect(h.text()).not.toContain("Cannot read progress");
    expect(model.value).toBeDefined();
  });

  it("replans on a new local day without any action", async () => {
    const { text } = withOpenAttempt();
    h = await mount({ text, hash: "#/today", now: "2026-12-21T23:50:00-08:00" });
    expect(model.value!.today).toBe("2026-12-21");
    advance(20);
    await retry();
    expect(model.value!.today).toBe("2026-12-22");
  });
});

// Source: PUT-26's review: a locked lesson offers no teach or worked-example link, and the MAA's own PDF opens beside the archive's.
describe("links and locks", () => {
  it("shows no teach or worked-example link on a locked lesson", async () => {
    h = await mount({ text: log().placeAt(2).text(), content: graphContent(), hash: "#/lesson/smoothing" });
    expect(model.value!.loaded.state.skills["smoothing"]?.status).toBe("locked");
    expect(h.text()).not.toContain("Worked example:");
    expect(h.root.querySelector('a[href="https://web.evanchen.cc/handouts/Ineq/en.pdf"]')).toBeNull();
  });

  // Source: PUT-30's proof read: each Putnam PDF's Web Archive copy is a link beside the original, and an exam paper's solutions stay shut until the whole paper is finished.
  describe("Putnam second links and exam papers", () => {
    const hrefs = (): string[] => [...h!.root.querySelectorAll("a")].map((a) => a.getAttribute("href") ?? "");
    const kageExam = (finish: boolean): { text: string; first: string } => {
      const l = log();
      l.placeAt(8);
      const paper = { id: "putnam-2012", problemIds: ["a1", "a2", "a3", "a4", "a5", "a6", "b1", "b2", "b3", "b4", "b5", "b6"].map((q) => `putnam-2012-${q}`) };
      const packetId = "exam-kage";
      l.add("packet.started", { packetId, kind: "exam", hat: "kage", paperId: paper.id, problemIds: paper.problemIds });
      const first = l.add("attempt.started", { problemId: paper.problemIds[0], mode: "exam" });
      l.tick(1);
      l.add("attempt.finished", { attemptId: first, outcome: "partial", selfGrade: 0 });
      if (finish) {
        for (const pid of paper.problemIds.slice(1)) {
          const id = l.add("attempt.started", { problemId: pid, mode: "exam" });
          l.tick(1);
          l.add("attempt.finished", { attemptId: id, outcome: "partial", selfGrade: 0 });
        }
        l.add("packet.finished", { packetId });
      }
      return { text: l.text(), first };
    };

    it("keeps the solution and its Web Archive copy off a finished exam problem while the paper is still open", async () => {
      const { text, first } = kageExam(false);
      h = await mount({ text, hash: `#/problem/${first}` });
      const p = model.value!.loaded.state.catalog["putnam-2012-a1"]!;
      expect(p.solutionUrl).toBeDefined();
      expect(h.text()).toContain("Finished");
      expect(hrefs()).not.toContain(p.solutionUrl);
      expect(hrefs()).not.toContain(p.solutionArchiveUrl);
      expect(h.text()).not.toContain("Open the solution");
    });

    it("opens the solution and its Web Archive copy once the whole paper is finished", async () => {
      const { text, first } = kageExam(true);
      h = await mount({ text, hash: `#/problem/${first}` });
      const p = model.value!.loaded.state.catalog["putnam-2012-a1"]!;
      expect(hrefs()).toContain(p.solutionUrl);
      expect(hrefs()).toContain(p.solutionArchiveUrl);
    });

    // Source: PUT-30's review: after both Kage papers have been taken the picker reuses the oldest one, and its earlier sitting must not open the new sitting's solutions.
    it("keeps the solutions shut during a retake of a paper taken before, and opens them when that sitting ends", async () => {
      const q = ["a1", "a2", "a3", "a4", "a5", "a6", "b1", "b2", "b3", "b4", "b5", "b6"];
      const text = (retakeProblems: number): { text: string; retake: string } => {
        const l = log();
        l.placeAt(8);
        const sit = (year: string, day: string, packetId: string, problems: number): string => {
          const ids = q.map((x) => `putnam-${year}-${x}`);
          l.day(day);
          l.add("packet.started", { packetId, kind: "exam", hat: "kage", paperId: `putnam-${year}`, problemIds: ids });
          let first = "";
          ids.slice(0, problems).forEach((pid, i) => {
            const id = l.add("attempt.started", { problemId: pid, mode: "exam" });
            if (i === 0) first = id;
            l.tick(1);
            l.add("attempt.finished", { attemptId: id, outcome: "partial", selfGrade: 0 });
          });
          if (problems === ids.length) l.add("packet.finished", { packetId });
          return first;
        };
        sit("2012", "2026-12-21", "exam-1", 12);
        sit("2014", "2026-12-29", "exam-2", 12);
        const retake = sit("2012", "2027-01-06", "exam-3", retakeProblems);
        return { text: l.text(), retake };
      };
      const open = text(1);
      h = await mount({ text: open.text, hash: `#/problem/${open.retake}`, now: "2027-01-06T19:30:00-08:00" });
      const p = model.value!.loaded.state.catalog["putnam-2012-a1"]!;
      expect(model.value!.loaded.state.attempts[open.retake]?.packetId).toBe("exam-3");
      expect(h.text()).toContain("Finished");
      expect(hrefs()).not.toContain(p.solutionUrl);
      expect(hrefs()).not.toContain(p.solutionArchiveUrl);
      h.unmount();
      const done = text(12);
      h = await mount({ text: done.text, hash: `#/problem/${done.retake}`, now: "2027-01-06T20:30:00-08:00" });
      expect(hrefs()).toContain(p.solutionUrl);
      expect(hrefs()).toContain(p.solutionArchiveUrl);
    });

    it("keeps an exam solution off a practice-mode record of an exam problem", async () => {
      const l = log();
      const id = l.attempt("putnam-2012-a2", { minutes: 5 });
      h = await mount({ text: l.text(), hash: `#/problem/${id}` });
      const p = model.value!.loaded.state.catalog["putnam-2012-a2"]!;
      expect(hrefs()).not.toContain(p.solutionUrl);
      expect(hrefs()).not.toContain(p.solutionArchiveUrl);
    });

    it("shows the archive's own link, the MAA's second copy and the Web Archive copy of a Putnam statement, and its solution links once graded", async () => {
      const l = log();
      const id = l.attempt("putnam-2019-a1", { minutes: 5 });
      h = await mount({ text: l.text(), hash: `#/problem/${id}` });
      const p = model.value!.loaded.state.catalog["putnam-2019-a1"]!;
      expect([p.where, p.officialUrl, p.archiveUrl, p.solutionUrl, p.solutionArchiveUrl].every((u) => !!u)).toBe(true);
      for (const u of [p.where, p.officialUrl, p.archiveUrl, p.solutionUrl, p.solutionArchiveUrl]) expect(hrefs()).toContain(u);
    });
  });

  // Source: PUT-30's review: a locked skill shows its name and what it needs, so its trigger appears on no screen, including after a recognition miss.
  it("keeps the trigger of a locked technique off its lesson page, the Level Map and Review, and offers it no step", async () => {
    const l = log();
    l.placeAt(3, ["algebra"]);
    l.attempt("amc10a-2003-18", { outcome: "partial", missType: "recognition" });
    h = await mount({ text: l.text(), hash: "#/lesson/polynomial-remainder" });
    const s = model.value!.loaded.state;
    const trigger = s.content.techniques.find((t) => t.id === "polynomial-remainder")!.trigger;
    expect(s.skills["polynomial-remainder"]?.status).toBe("locked");
    // The missed problem is tagged Vieta, whose own prerequisite is the locked Polynomial remainder.
    expect(s.skills["vieta"]?.status).toBe("locked");
    expect(s.cards["technique-vieta"]).toBeUndefined();
    expect(h.text()).toContain("Polynomial remainder");
    const vieta = s.content.techniques.find((t) => t.id === "vieta")!.trigger;
    for (const hash of ["#/lesson/polynomial-remainder", "#/lesson/vieta", "#/graph?node=polynomial-remainder", "#/graph?node=vieta", "#/review"]) {
      await h.go(hash);
      expect(h.text(), hash).not.toContain(trigger);
      expect(h.text(), hash).not.toContain(vieta);
      expect(h.root.querySelector('a[href^="http"]'), hash).toBeNull();
    }
    await h.go("#/graph?node=polynomial-remainder");
    expect(h.text()).toContain("Locked until");
  });

  it("renders the MAA's own PDF on a Putnam problem that has one", async () => {
    const l = log();
    const id = l.add("attempt.started", { problemId: "putnam-2018-a1", mode: "learn" });
    h = await mount({ text: l.text(), hash: `#/problem/${id}` });
    expect(h.root.querySelector('a[href="https://maa.org/wp-content/uploads/2024/10/2018PutnamProblems.pdf"]')).not.toBeNull();
    expect(h.root.querySelector('a[href="https://kskedlaya.org/putnam-archive/2018.pdf"]')).not.toBeNull();
  });

  it("lists no exam problem and no retired stub in the Level Map", async () => {
    h = await mount({ text: log().placeAt(2).text(), hash: "#/graph?tab=map&cell=algebra:1" });
    const state = model.value!.loaded.state;
    const hidden = Object.values(state.catalog).filter((p) => p.tracks.includes("algebra") && p.level === 1 && (p.exam || p.source === "retired"));
    expect(hidden.length).toBeGreaterThan(0);
    const listed = Object.values(state.catalog).filter((p) => p.tracks.includes("algebra") && p.level === 1 && !p.exam && p.source !== "retired");
    expect(listed.length).toBeGreaterThan(0);
    const text = h.text();
    expect(listed.filter((p) => text.includes(p.label)).length).toBeGreaterThan(0);
    for (const p of hidden) expect(text, p.id).not.toContain(p.label);
  });

  // Source: PUT-30's review: the contest accepted both D and E on AMC 12B 2012 #12, so the checker takes both and still rejects another choice.
  it("accepts either official answer of AMC 12B 2012 #12 and rejects another choice", async () => {
    const l = log();
    const id = l.add("attempt.started", { problemId: "amc12b-2012-12", mode: "learn" });
    h = await mount({ text: l.text(), hash: `#/problem/${id}` });
    for (const [answer, shown] of [["E", "Correct."], ["d", "Correct."], ["A", "Not yet"]] as const) {
      await h.type("Answer", answer);
      await h.click("Check");
      expect(h.text(), answer).toContain(shown);
    }
  });

  // Source: PUT-30's review: a packet saved before problems left practice keeps its recorded work but offers no start that goes nowhere.
  describe("a packet saved before problems left practice", () => {
    it("offers no Start on a retired placement problem and does not count it as pending", async () => {
      const l = log();
      l.add("packet.started", { packetId: "placement-1", kind: "placement", problemIds: ["own-la-01", "amc8-2002-1"] });
      h = await mount({ text: l.text(), hash: "#/today" });
      expect(h.text()).toContain("0 of 1 done");
      expect(h.text()).not.toContain(model.value!.loaded.state.catalog["own-la-01"]!.label);
      expect(h.root.querySelectorAll(".placement .list li").length).toBe(1);
    });

    // Source: the captain's choice "Leave 2026 out for now, merge the rest": saved work on a withheld problem stays, as a record with no source to open.
    it("keeps an old attempt on a withheld Putnam 2026 problem as a record with no source or solution link", async () => {
      const l = log();
      const id = l.attempt("putnam-2026-a1", { minutes: 5 });
      h = await mount({ text: l.text(), hash: `#/problem/${id}` });
      expect(h.text()).toContain("left practice");
      expect([...h.root.querySelectorAll("a")].map((a) => a.getAttribute("href") ?? "").filter((u) => u.includes("kskedlaya"))).toEqual([]);
    });

    it("starts nothing on a half of a session whose Putnam problems are now exam papers", async () => {
      const l = log();
      const ids = ["a1", "a2", "a3", "b1", "b2", "b3"].map((s) => `putnam-2012-${s}`);
      l.add("packet.started", { packetId: "session-1", kind: "session", problemIds: ids });
      h = await mount({ text: l.text(), hash: "#/session/session-1" });
      expect(h.has("Start packet 1")).toBe(false);
      expect(h.text()).toContain("left practice");
      expect(h.store.events().filter((e) => e.type === "attempt.started")).toEqual([]);
    });

    it("shows a quiz row with no start for a retired problem and counts only the offered ones", async () => {
      const l = log();
      l.add("packet.started", { packetId: "quiz-1", kind: "timed", problemIds: ["own-la-01", "amc8-2002-1"] });
      h = await mount({ text: l.text(), hash: "#/quiz/quiz-1", now: "2026-12-21T18:05:00-08:00" });
      expect(h.text()).toContain("no longer offered");
      expect(h.text()).toContain("Finish quiz (0 of 1 done)");
    });

    it("retakes a finished quiz with the problems still offered, and offers no retake when none is left", async () => {
      const l = log();
      l.add("packet.started", { packetId: "quiz-1", kind: "timed", problemIds: ["own-la-01", "amc8-2002-1"] });
      l.add("packet.finished", { packetId: "quiz-1" });
      l.add("packet.started", { packetId: "quiz-2", kind: "timed", problemIds: ["own-la-01", "own-la-02"] });
      l.add("packet.finished", { packetId: "quiz-2" });
      h = await mount({ text: l.text(), hash: "#/quiz/quiz-2", now: "2026-12-21T18:05:00-08:00" });
      expect(h.has(/^Retake/)).toBe(false);
      expect(h.text()).toContain("cannot be retaken");
      await h.go("#/quiz/quiz-1");
      await h.click(/^Retake/);
      const retake = h.store.events().filter((e) => e.type === "packet.started").pop();
      expect(retake?.problemIds).toEqual(["amc8-2002-1"]);
    });

    it("keeps an already-started session half read-only and off Today, without awarding anything", async () => {
      const l = log();
      const ids = ["a1", "a2", "a3", "b1", "b2", "b3"].map((s) => `putnam-2012-${s}`);
      l.add("packet.started", { packetId: "session-1", kind: "session", problemIds: ids });
      for (const id of ids.slice(0, 3)) l.add("attempt.started", { problemId: id, mode: "session" });
      h = await mount({ text: l.text(), hash: "#/session/session-1" });
      const before = h.store.events().length;
      expect(h.text()).toContain("left practice");
      expect(h.has(/^Finish/)).toBe(false);
      expect(h.has(/^Start packet/)).toBe(false);
      await h.go("#/today");
      expect(model.value!.plan.items.some((i) => i.kind === "session")).toBe(false);
      expect(model.value!.plan.items.length).toBeGreaterThan(0);
      expect(h.store.events().length).toBe(before);
    });

    it("opens an old attempt on a retired or reserved problem as a record only: no source, answer box, hint, solution or Finish", async () => {
      for (const problemId of ["own-la-01", "aime-2025-ii-12"]) {
        const l = log();
        const id = l.add("attempt.started", { problemId, mode: "learn" });
        h = await mount({ text: l.text(), hash: `#/problem/${id}` });
        const before = h.store.events().length;
        expect(h.text(), problemId).toContain("has left practice");
        expect(h.root.querySelector("input, textarea, a[href^='http']"), problemId).toBeNull();
        expect(h.has(/^(Finish|Check|Hint)/), problemId).toBe(false);
        document.dispatchEvent(new KeyboardEvent("keydown", { key: " " }));
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "i" }));
        await flush();
        expect(h.store.events().length, problemId).toBe(before);
        h.unmount();
        h = undefined;
      }
    });

    // Source: PUT-30's review: a record-only attempt still shows the proof versions and journal the learner saved before the problem left practice.
    it("shows the saved proof versions and journal of an old attempt on a problem that has left practice, with no way to edit them", async () => {
      const l = log();
      const id = l.attempt("own-la-01", { outcome: "solved", minutes: 20 });
      // A blank save comes first; the entry that holds the learner's text is a later save.
      l.add("journal.saved", { attemptId: id, firstMove: "", failedIdea: "", keyLemma: "", tool: "", memoryTag: "", explainIt: "" });
      l.add("journal.saved", { attemptId: id, firstMove: "Row reduce first.", failedIdea: "", keyLemma: "", tool: "", memoryTag: "", explainIt: "" });
      const open = l.add("attempt.started", { problemId: "own-la-02", mode: "learn" });
      // The kernel's log parser ignores proof.saved, so Log cannot write it; the lines go in beside its text.
      const saved = (n: number, attemptId: string, version: number, markdown: string): string => JSON.stringify({ v: 1, id: `e-proof-${n}`, at: "2026-12-21T18:10:00-08:00", type: "proof.saved", attemptId, version, markdown });
      const text = `${l.text()}\n${saved(1, id, 1, "First draft of the argument.")}\n${saved(2, id, 2, "Second draft of the argument.")}\n${saved(3, open, 1, "Unfinished draft.")}\n`;
      h = await mount({ text, hash: `#/problem/${id}` });
      const before = h.store.events().length;
      expect(h.text()).toContain("Version 2");
      expect(h.text()).toContain("Second draft of the argument.");
      expect(h.text()).toContain("Version 1");
      expect(h.text()).toContain("Row reduce first.");
      expect(h.root.querySelector("input, textarea")).toBeNull();
      await h.go(`#/problem/${open}`);
      expect(h.text()).toContain("Unfinished draft.");
      expect(h.root.querySelector("input, textarea")).toBeNull();
      // Text typed on this device and never saved as a version stays readable too, with no editor.
      const { getStore } = await import("../src/ui/model.ts");
      localStorage.setItem(`putnam.draft.${getStore().kind}.${open}`, "Only on this device.");
      await h.go("#/today");
      await h.go(`#/problem/${open}`);
      expect(h.text()).toContain("Only on this device.");
      expect(h.root.querySelector("input, textarea")).toBeNull();
      localStorage.removeItem(`putnam.draft.${getStore().kind}.${open}`);
      await h.go(`#/journal/${id}`);
      expect(h.text()).toContain("Row reduce first.");
      expect(h.root.querySelector("input, textarea")).toBeNull();
      expect(h.store.events().length).toBe(before);
    });

    // Source: PUT-30's review: Finish records the rows it skipped, so a quiz finished earlier keeps the result it had.
    it("skips a retired quiz row only when Finish records it, and leaves a quiz finished earlier as it was", async () => {
      const l = log();
      l.add("packet.started", { packetId: "quiz-old", kind: "timed", problemIds: ["own-la-01"] });
      l.add("packet.finished", { packetId: "quiz-old" });
      l.add("packet.started", { packetId: "quiz-new", kind: "timed", problemIds: ["own-la-01"] });
      h = await mount({ text: l.text(), hash: "#/quiz/quiz-new", now: "2026-12-21T18:05:00-08:00" });
      const old = model.value!.loaded.state.quizzes.find((q) => q.packetId === "quiz-old")!;
      const oldMissed = old.results.filter((r) => !r.passed).map((r) => r.techniqueId);
      expect(oldMissed.length).toBeGreaterThan(0);
      await h.click(/^Finish quiz/);
      expect(h.store.events().filter((e) => e.type === "packet.finished").pop()).toMatchObject({ packetId: "quiz-new", skipped: ["own-la-01"] });
      const s = model.value!.loaded.state;
      expect(s.quizzes.find((q) => q.packetId === "quiz-new")?.results).toEqual([]);
      expect(s.followups.filter((f) => f.kind === "quiz-miss").map((f) => f.id)).toEqual(["quiz-miss:quiz-old"]);
      expect(s.quizzes.find((q) => q.packetId === "quiz-old")?.results.filter((r) => !r.passed).map((r) => r.techniqueId)).toEqual(oldMissed);
      expect(h.text()).not.toContain("Every technique passed");
      expect(h.text()).toContain("No problem of this quiz could be taken");
    });
  });

  // Source: PUT-30's review: a retired problem named by an old record is never begun as new practice.
  it("starts no attempt on a retired problem and sends the learner back to Today", async () => {
    h = await mount({ text: log().text(), hash: "#/review" });
    const before = h.store.events().length;
    const { startAttempt } = await import("../src/ui/actions.ts");
    await startAttempt(model.value!.loaded.state, "own-la-01", "learn");
    expect(h.store.events().length).toBe(before);
    expect(location.hash).toBe("#/today");
  });
});
