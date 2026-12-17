// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { advance, flush, mount, model, type Harness } from "./ui.ts";
import { graphContent } from "./graphContent.ts";
import { Log } from "./helpers.ts";
import { safeHref } from "../src/ui/common.tsx";
import { readExtras } from "../src/ui/extras.ts";
import { layout } from "../src/ui/screens/graph.tsx";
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
  ids.forEach((id, i) => l.addProblem({ id, label: `Quiz ${i + 1}`, tracks: ["algebra"], level: 1, rating: 1200, answer: "1", statement: "One.", techniques: ["am-gm"], hints: ["a", "b", "c"] }));
  // An older, still open attempt of the first quiz problem, begun before the quiz existed.
  l.add("attempt.started", { problemId: "own-q-1", mode: "learn" });
  l.add("packet.started", { packetId: "quiz-1", kind: "timed", problemIds: ids });
  return { text: l.text(), ids };
}

describe("resuming an attempt", () => {
  it("starts a fresh quiz attempt rather than resuming an older open attempt that replay would not credit to the quiz", async () => {
    h = await mount({ text: quizLog().text, content: graphContent(), hash: "#/quiz/quiz-1" });
    await h.click("Start");
    expect(events().filter((e) => e.type === "attempt.started" && e.problemId === "own-q-1")).toHaveLength(2);
    const attempts = Object.values(model.value!.loaded.state.attempts).filter((a) => a.problemId === "own-q-1");
    expect(attempts.map((a) => [a.activity, a.packetId])).toEqual([["problem", undefined], ["quiz", "quiz-1"]]);
  });

  it("continues an unfinished lesson exercise before offering the next one", async () => {
    h = await mount({ text: "", content: graphContent(), hash: "#/lesson/am-gm" });
    await h.click("Start practice problem 1");
    await h.go("#/lesson/am-gm");
    expect(h.text()).toContain("Continue practice problem 1");
    await h.click("Continue practice problem 1");
    expect(events().filter((e) => e.type === "attempt.started")).toHaveLength(1);
  });
});

describe("forms belong to one attempt", () => {
  it("does not carry a typed answer from one attempt to another through browser history", async () => {
    const l = log();
    l.addProblem({ id: "own-a-1", label: "A", tracks: ["algebra"], level: 1, rating: 1200, answer: "1", statement: "One." });
    l.addProblem({ id: "own-a-2", label: "B", tracks: ["algebra"], level: 1, rating: 1200, answer: "2", statement: "Two." });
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
    h = await mount({ text: quizLog().text, content: graphContent(), hash: "#/quiz/quiz-1" });
    await h.click("Start");
    const finish = [...h.root.querySelectorAll("button")].find((b) => b.textContent === "Finish attempt") as HTMLButtonElement;
    expect(finish.disabled).toBe(true);
  });

  it("appends no hint when the h key is pressed during a quiz problem", async () => {
    h = await mount({ text: quizLog().text, content: graphContent(), hash: "#/quiz/quiz-1" });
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
    expect(buttons().find((b) => b.textContent === "Continue")?.disabled).toBe(false);
    expect(buttons().filter((b) => b.textContent === "Start").every((b) => b.disabled)).toBe(true);
    await h.click(/^Finish quiz/);
    expect(events().filter((e) => e.type === "packet.finished")).toHaveLength(1);
    expect(model.value!.loaded.state.quizzes[0]?.results).toEqual([{ techniqueId: "am-gm", passed: false }]);
  });
});

describe("a typed proof", () => {
  const open = (): { text: string; id: string } => {
    const l = log();
    const id = l.add("attempt.started", { problemId: "own-proof-01", mode: "learn" });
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
    const second = (await import("../src/ui/model.ts")).makeEvent("attempt.started", { problemId: "own-proof-01", mode: "learn" });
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

  it("gives a locked level the unlock condition and its past problems once it is open", async () => {
    h = await mount({ text: gateLog(), hash: "#/map?cell=algebra:4" });
    expect(h.text()).toContain("It needs 3 solves in L3 Genin: 0 so far.");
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
