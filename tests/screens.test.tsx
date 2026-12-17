// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { mount, type Harness } from "./ui.ts";
import { graphContent } from "./graphContent.ts";
import { Log, SHIPPED_GATE_PROOFS } from "./helpers.ts";

// Intent (PUT-13 goal): the Naruto scenes are an achievement system with no new currency, leaderboard, streak or speed
// points; each scene is worn only once its kernel milestone is reached; training settings are saved to the log.

let h: Harness | undefined;
afterEach(() => {
  h?.unmount();
  h = undefined;
});

const ROUTES = ["today", "journal/none", "lesson/am-gm", "graph", "map", "tricks", "review", "quiz/none", "session/none", "latex", "progress", "stages", "settings"];

describe("no streak, leaderboard, speed or currency anywhere", () => {
  it("shows none of those words on any screen, for a log with the proof gate open", async () => {
    const log = new Log("2026-12-21", 18).openProofGate(SHIPPED_GATE_PROOFS);
    const real = log.add("attempt.started", { problemId: "amc8-2005-1", mode: "learn" });
    const ids = [1, 2, 3, 4, 5, 6].map((n) => `own-sw-${n}`);
    ids.forEach((id, i) => log.addProblem({ id, label: `Sweep ${i + 1}`, tracks: ["number-theory"], level: 4, rating: 1900, kind: "proof" }));
    log.add("packet.started", { packetId: "session-sw", kind: "session", problemIds: ids });
    h = await mount({ text: log.text(), content: graphContent(), now: "2026-12-21T19:00:00-08:00" });
    for (const r of [...ROUTES, `problem/${real}`, "session/session-sw"]) {
      await h.go(`#/${r}`);
      if (r === `problem/${real}` || r === "session/session-sw") expect(h.text(), `route ${r} rendered`).not.toMatch(/is not in your log|No weekly session is open/);
      expect(h.text(), `route ${r}`).not.toMatch(/streak|leaderboard|ranking|speed bonus|speed points|coins?\b|gems?\b|\bchakra points/i);
    }
  });
});

describe("the stages screen", () => {
  it("offers only the unlocked scenes and wears the one picked", async () => {
    const log = new Log("2026-12-21", 18).openProofGate(SHIPPED_GATE_PROOFS);
    h = await mount({ text: log.text(), hash: "#/stages" });
    const cards = [...h.root.querySelectorAll("li.stage")].map((e) => e.getAttribute("aria-label"));
    expect(cards).toEqual([
      expect.stringMatching(/^Team 7.*: unlocked$/),
      expect.stringMatching(/^Chūnin Exams: unlocked$/),
      expect.stringMatching(/: locked$/),
      expect.stringMatching(/: locked$/),
    ]);
    // The furthest open scene is worn by default; the other open one can be picked.
    expect(h.root.querySelector(".app")?.getAttribute("data-stage")).toBe("chunin");
    await h.click("Wear this scene");
    expect(h.root.querySelector(".app")?.getAttribute("data-stage")).toBe("bell");
    await h.click("Follow the furthest scene");
    expect(h.root.querySelector(".app")?.getAttribute("data-stage")).toBe("chunin");
    // A locked scene has no wear button; the only button left is the disabled one on the worn scene.
    expect([...h.root.querySelectorAll("li.stage button")].map((b) => b.textContent)).toEqual(["Wear this scene", "Wearing this scene"]);
  });

  it("opens only the bell test on a fresh log", async () => {
    h = await mount({ text: "", hash: "#/stages" });
    expect(h.root.querySelectorAll("li.stage.open")).toHaveLength(1);
    expect(h.root.querySelector(".app")?.getAttribute("data-stage")).toBe("bell");
  });
});

describe("settings", () => {
  it("appends one settings.changed with only the changed weekly hours", async () => {
    h = await mount({ text: "", hash: "#/settings" });
    await h.type("Weekly hours", "9");
    await h.click("Save");
    const changed = h.store.events().filter((e) => e.type === "settings.changed");
    expect(changed).toHaveLength(1);
    expect(changed[0]?.settings).toEqual({ weeklyHours: 9 });
    expect(h.text()).toContain("Saved.");
  });

  it("refuses 0 weekly hours and records nothing", async () => {
    h = await mount({ text: "", hash: "#/settings" });
    await h.type("Weekly hours", "0");
    await h.click("Save");
    expect(h.text()).toContain("Weekly hours must be between 1 and 40.");
    expect(h.store.events()).toHaveLength(0);
  });
});
