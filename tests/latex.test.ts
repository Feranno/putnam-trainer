import { describe, expect, it } from "vitest";
import { readExtras } from "../src/ui/extras.ts";
import { braceNote, DRILLS, dueDrills, latexReplay, normalizedMathml, sameMath } from "../src/ui/latex.ts";
import { mathProblems } from "../src/ui/screens/proof.tsx";

// Intent (PUT-5, LaTeX drills): an answer is checked by rendering target and answer with KaTeX to MathML and comparing
// normalized trees, so equivalent spellings pass; two correct in a row masters a drill, which then returns on a schedule.

describe("sameMath", () => {
  it("accepts equivalent spellings of one expression", () => {
    expect(sameMath("\\frac{1}{2}", "\\frac12")).toBe(true);
    expect(sameMath("x^{2}+1", "x^2 + 1")).toBe(true);
    expect(sameMath("a \\equiv b \\pmod{n}", "a\\equiv b\\pmod n")).toBe(true);
  });
  it("rejects a different expression", () => {
    expect(sameMath("\\frac{1}{2}", "\\frac{1}{3}")).toBe(false);
    expect(sameMath("x^{2}", "x_{2}")).toBe(false);
  });
  it("rejects what does not parse, and says where", () => {
    expect(sameMath("x^{2}", "x^{")).toBe(false);
    const r = normalizedMathml("\\fraq{1}{2}");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain("\\fraq");
  });
  it("keeps the source TeX out of the compared tree", () => {
    const r = normalizedMathml("\\frac{1}{2}");
    expect(r.ok).toBe(true);
    expect(r.ok && r.mathml.includes("annotation")).toBe(false);
  });
});

describe("braceNote", () => {
  it("counts unclosed and stray braces, and skips escaped ones", () => {
    expect(braceNote("\\frac{1}{2")).toBe("1 opening brace is not closed.");
    expect(braceNote("a}")).toBe("A closing brace has no opening brace.");
    expect(braceNote("\\{x\\}")).toBeUndefined();
  });
});

describe("mathProblems in a proof draft", () => {
  it("lists each bad math run with its position and leaves good ones alone", () => {
    const text = "Let $x^{2}$ and then $\\fraq{1}{2}$ hold.";
    const bad = mathProblems(text);
    expect(bad).toHaveLength(1);
    expect(bad[0]).toMatchObject({ at: text.indexOf("$\\fraq"), tex: "\\fraq{1}{2}" });
  });
});

const ev = (n: number, drillId: string, correct: boolean, day = "2026-12-21") => ({ v: 1 as const, id: `x-${n}`, at: `${day}T19:0${n}:00-08:00`, type: "latex.drilled" as const, drillId, correct });

describe("latexReplay", () => {
  it("masters a drill after two correct in a row, and a wrong answer in between restarts the count", () => {
    const st = latexReplay([ev(1, "fractions-powers", true), ev(2, "fractions-powers", false), ev(3, "fractions-powers", true)]);
    expect(st["fractions-powers"]).toMatchObject({ tries: 3, correct: 2, streak: 1, mastered: false });
    const st2 = latexReplay([ev(1, "fractions-powers", true), ev(2, "fractions-powers", true)]);
    expect(st2["fractions-powers"]).toMatchObject({ streak: 2, mastered: true });
  });
  it("schedules a mastered drill for a later day, and a wrong answer after mastery brings it back the same day", () => {
    const mastered = [ev(1, "matrices", true), ev(2, "matrices", true)];
    const st = latexReplay(mastered);
    expect(st["matrices"]?.due && st["matrices"].due > "2026-12-21").toBe(true);
    expect(dueDrills(st, "2026-12-21")).toEqual([]);
    const lapsed = latexReplay([...mastered, ev(3, "matrices", false)]);
    expect(lapsed["matrices"]?.due).toBe("2026-12-21");
    expect(dueDrills(lapsed, "2026-12-21").map((d) => d.id)).toEqual(["matrices"]);
  });
  it("shows at most three drills a day", () => {
    const evs = DRILLS.flatMap((d, i) => [ev(i, d.id, true), ev(i + 1, d.id, true), ev(i + 2, d.id, false)]);
    expect(dueDrills(latexReplay(evs), "2026-12-21")).toHaveLength(3);
  });
});

describe("readExtras", () => {
  const draft = (id: string, version: number, markdown: string) => JSON.stringify({ v: 1, id, at: "2026-12-21T19:00:00-08:00", type: "proof.saved", attemptId: "a-1", version, markdown });
  it("restores drafts by attempt, oldest version first, and drill events, from the log text the kernel ignores", () => {
    const text = [draft("d2", 2, "second"), draft("d1", 1, "first"), JSON.stringify(ev(1, "matrices", true)), "not json", JSON.stringify({ v: 1, id: "q", at: "2026-12-21T19:00:00-08:00", type: "proof.saved", attemptId: "a-1", version: 0, markdown: "bad version" })].join("\n");
    const x = readExtras(text);
    expect(x.drafts["a-1"]?.map((d) => d.markdown)).toEqual(["first", "second"]);
    expect(x.drills).toHaveLength(1);
  });
  it("reads a repeated id once", () => {
    const x = readExtras([draft("d1", 1, "once"), draft("d1", 1, "once")].join("\n"));
    expect(x.drafts["a-1"]).toHaveLength(1);
  });
});
