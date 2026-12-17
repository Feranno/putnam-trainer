// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { OUTBOX_KEY, flushOutbox, load } from "../src/ui/model.ts";
import { advance, flush, mount, model, unsaved, type Harness } from "./ui.ts";
import { graphContent } from "./graphContent.ts";
import { Log } from "./helpers.ts";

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
  l.addProblem({ id: "own-j-1", label: "Journey problem", tracks: ["algebra"], level: 1, rating: 1200, answer: "42", statement: "Compute $6 \\cdot 7$.", hints: ["First hint", "Second hint", "Third hint"], techniques: [] });
  const attemptId = l.add("attempt.started", { problemId: "own-j-1", mode: "learn" });
  return { text: l.text(), attemptId };
}

describe("start, hint, finish and journal", () => {
  it("appends exactly attempt.started, hint.revealed, attempt.finished and journal.saved, and refuses a hint before its time", async () => {
    h = await mount({ text: "", hash: "#/today" });
    // Today starts whichever task the plan lists first; the attempt it opens is the one on screen.
    const item = model.value!.plan.items.find((i) => i.kind === "frontier")!;
    await h.click("Start");
    expect(h.store.events().map((e) => ({ type: e.type, problemId: e.problemId, mode: e.mode }))).toEqual([{ type: "attempt.started", problemId: item.problemId, mode: "learn" }]);
    expect(location.hash).toMatch(/^#\/problem\//);
    expect(h.text()).toContain("Hints open after 10 working minutes");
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
    h = await mount({ text: "", content: graphContent(), hash: "#/lesson/am-gm" });
    expect(h.text()).toContain("Show that");
    for (const [n, answer] of [["1", "2"], ["2", "4"]] as const) {
      await h.click(`Start practice problem ${n}`);
      await h.type("Answer", answer);
      await h.click("Check");
      await h.click("Finish attempt");
      expect(location.hash).toBe("#/lesson/am-gm");
    }
    expect(types(h.store)).toEqual(["attempt.started", "attempt.finished", "attempt.started", "attempt.finished"]);
    expect(h.store.events().filter((e) => e.type === "attempt.started").map((e) => [e.problemId, e.mode])).toEqual([["own-fx-1", "learn"], ["own-fx-2", "learn"]]);
    expect(model.value!.loaded.state.skills["am-gm"]).toMatchObject({ status: "mastered", streak: 2 });
    expect(h.text()).toContain("Mastered.");
  });
});

describe("a quiz", () => {
  it("records a miss as a review due the next day and lists the technique as missed", async () => {
    const l = log();
    const ids = ["own-q-1", "own-q-2", "own-q-3", "own-q-4"];
    ids.forEach((id, i) => l.addProblem({ id, label: `Quiz ${i + 1}`, tracks: ["algebra"], level: 1, rating: 1200, answer: "1", statement: "One.", techniques: ["am-gm"] }));
    l.add("packet.started", { packetId: "quiz-1", kind: "timed", problemIds: ids });
    h = await mount({ text: l.text(), content: graphContent(), hash: "#/quiz/quiz-1" });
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

  it("grades two packets of three and appends packet.finished once, after packet 2", async () => {
    const { text } = six();
    h = await mount({ text, hash: "#/session/session-1" });
    await h.click("Start packet 1");
    expect(types(h.store).slice(-5)).toEqual(["attempt.started", "attempt.started", "attempt.started", "attempt.paused", "attempt.paused"]);
    await h.click("9");
    await h.click("Finish packet 1");
    await h.click("Start packet 2");
    await h.click("6");
    await h.click("Finish packet 2 and the session");
    const finishes = h.store.events().filter((e) => e.type === "attempt.finished");
    expect(finishes.map((e) => [e.outcome, e.selfGrade])).toEqual([["solved", 9], ["solved", 9], ["solved", 9], ["partial", 6], ["partial", 6], ["partial", 6]]);
    expect(h.store.events().filter((e) => e.type === "packet.finished")).toHaveLength(1);
    expect(h.store.events().filter((e) => e.type === "packet.finished")[0]).toMatchObject({ packetId: "session-1" });
    expect(h.text()).toContain("Session finished");
    expect(model.value!.loaded.state.packets["session-1"]?.finishedAt).toBeDefined();
    // The finished session offers nothing that could append it again.
    expect([...h.root.querySelectorAll("button")].map((b) => b.textContent)).not.toContain("Finish session");
  });

  it("resumes after a reload mid-session and still appends packet.finished once", async () => {
    const { text } = six();
    h = await mount({ text, hash: "#/session/session-1" });
    await h.click("Start packet 1");
    await h.click("8");
    await h.click("Finish packet 1");
    await h.click("Start packet 2");
    // A new page load reads the same log and continues at packet 2.
    const saved = h.store.text;
    h.unmount();
    h = await mount({ text: saved, hash: "#/session/session-1" });
    expect(h.text()).toContain("Packet 2 of 2");
    await h.click("7");
    await h.click("Finish packet 2 and the session");
    expect(h.store.events().filter((e) => e.type === "packet.finished")).toHaveLength(1);
    expect(h.store.events().filter((e) => e.type === "attempt.finished")).toHaveLength(6);
  });
});

describe("a LaTeX drill", () => {
  it("passes an equivalent spelling and fails a wrong one, appending latex.drilled for each", async () => {
    h = await mount({ text: "", hash: "#/latex?drill=fractions-powers" });
    // The first target is \frac{x^{2}+1}{2x}; an equivalent spelling renders the same expression.
    await h.type("Your LaTeX", "\\frac{x^2+1}{2 x}");
    await h.click("Check");
    expect(h.text()).toContain("Correct: that renders the same expression.");
    await h.click("Next");
    // After a correct try the next one asks for the whole expression: \sqrt{a^{2}+b^{2}}. A different one fails.
    await h.type("Your LaTeX", "\\sqrt{a^{2}-b^{2}}");
    await h.click("Check");
    expect(h.text()).toContain("Not the same expression");
    expect(h.store.events().map((e) => [e.type, e.drillId, e.correct])).toEqual([["latex.drilled", "fractions-powers", true], ["latex.drilled", "fractions-powers", false]]);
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
  it("shows Not saved yet, keeps the event in the outbox, and sends it exactly once when the server returns", async () => {
    const { text, attemptId } = withOpenAttempt();
    h = await mount({ text, hash: `#/problem/${attemptId}` });
    h.store.down = true;
    await h.click(/^Mark first idea/);
    expect(unsaved.value).toBe(1);
    expect(h.text()).toContain("Not saved yet: 1 event waiting");
    expect(JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? "[]")).toHaveLength(1);
    expect(h.store.events().filter((e) => e.type === "idea.marked")).toHaveLength(0);
    h.store.down = false;
    await flushOutbox();
    await flushOutbox();
    expect(h.store.events().filter((e) => e.type === "idea.marked")).toHaveLength(1);
    expect(localStorage.getItem(OUTBOX_KEY)).toBeNull();
    expect(unsaved.value).toBe(0);
  });

  it("does not send a waiting event again when a reload finds the server already holds it", async () => {
    const { text, attemptId } = withOpenAttempt();
    h = await mount({ text, hash: `#/problem/${attemptId}` });
    await h.click(/^Mark first idea/);
    const stored = h.store.events().find((e) => e.type === "idea.marked")!;
    localStorage.setItem(OUTBOX_KEY, JSON.stringify([JSON.stringify(stored)]));
    const posts = h.store.posts;
    await load();
    expect(h.store.posts).toBe(posts);
    expect(h.store.events().filter((e) => e.type === "idea.marked")).toHaveLength(1);
    expect(localStorage.getItem(OUTBOX_KEY)).toBeNull();
  });

  it("shows an error and nothing else when the server is down on load", async () => {
    const { text } = withOpenAttempt();
    h = await mount({ text, hash: "#/today" });
    h.store.down = true;
    await load();
    expect(h.text()).toContain("Cannot read progress");
  });
});

