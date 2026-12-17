import { describe, expect, it } from "vitest";
import { bundledContentFiles } from "../src/bundledContent.ts";
import { ContentError, loadContent } from "../src/content.ts";
import { LEVEL_RATING_WINDOW, TRACKS } from "../src/rules.ts";

const files = bundledContentFiles;
const key = (suffix: string): string => {
  const k = Object.keys(files()).find((x) => x.endsWith(suffix));
  if (!k) throw new Error(`no ${suffix}`);
  return k;
};
const mutated = (suffix: string, from: string | RegExp, to: string): Record<string, string> => {
  const f = files();
  const k = key(suffix);
  const before = f[k] ?? "";
  const after = before.replace(from, to);
  if (after === before) throw new Error(`mutation ${String(from)} did not apply`);
  f[k] = after;
  return f;
};
const errorsOf = (f: Record<string, string>): string => {
  try {
    loadContent(f);
  } catch (e) {
    if (e instanceof ContentError) return e.problems.join("\n");
    throw e;
  }
  return "";
};

// Spec: "nine levels on the AoPS ladder, 46 nodes: 36 core plus analysis and linear algebra at L5-L9"; PUT-23: 30 technique cards plus L1-L2 basics, each with a teaching and a worked-example link.
describe("the committed content", () => {
  const c = loadContent(files());

  it("has a 6 x 9 roadmap of 46 nodes with analysis and linear algebra absent at L1-L4", () => {
    expect(c.roadmap.nodes).toHaveLength(54);
    expect(c.roadmap.nodes.filter((n) => !n.absent)).toHaveLength(46);
    expect(c.roadmap.tracks.map((t) => t.id)).toEqual([...TRACKS]);
    expect(c.roadmap.nodes.filter((n) => n.absent).map((n) => `${n.track}:${n.level}`)).toEqual([
      "analysis:1", "analysis:2", "analysis:3", "analysis:4", "linear-algebra:1", "linear-algebra:2", "linear-algebra:3", "linear-algebra:4",
    ]);
  });

  it("uses the spec's level thresholds", () => {
    expect(c.roadmap.levels.map((l) => [l.level, l.threshold])).toEqual([[1, 1075], [2, 1225], [3, 1375], [4, 1525], [5, 1675], [6, 1825], [7, 1975], [8, 2125], [9, 2275]]);
  });

  it("has thirty-seven technique cards, each with a verb trigger and four ladder rungs", () => {
    expect(c.techniques).toHaveLength(37);
    for (const t of c.techniques) {
      expect(Object.keys(t.ladder).sort()).toEqual(["apply", "choose", "combine", "hidden"]);
      expect(t.trigger.endsWith(".")).toBe(true);
    }
  });

  it("keeps every problem's rating inside its level and gives exactly three hints where hints exist", () => {
    expect(c.problems.length).toBeGreaterThan(15);
    for (const p of c.problems) {
      const [lo, hi] = LEVEL_RATING_WINDOW[p.level];
      expect(p.rating, p.id).toBeGreaterThanOrEqual(lo);
      expect(p.rating, p.id).toBeLessThanOrEqual(hi);
      if (p.hints) expect(p.hints).toHaveLength(3);
    }
    expect(c.problems.filter((p) => p.hints).length).toBeGreaterThan(0);
  });

  it("derives a rating from the AoPS prior: 1000 + 150 per difficulty point above 1", () => {
    expect(c.problems.find((p) => p.id === "putnam-2019-a1")?.rating).toBe(1825); // difficulty 6.5
    expect(c.problems.find((p) => p.id === "chen-otis-22")?.rating).toBe(1525);
  });

  // Source: PUT-30's review: a withheld problem is kept out of all new work, so an exam paper may not hold one.
  it("rejects an exam problem that is also withheld", () => {
    expect(errorsOf(mutated("putnam.yaml", "- id: putnam-2012-a1\n", "- id: putnam-2012-a1\n  withheld: true\n"))).toMatch(/withheld problem putnam-2012-a1/);
  });

  // Source: PUT-23, "do not put problems on the page": a problem is a label and a link.
  it("rejects a problem that carries a statement", () => {
    expect(errorsOf(mutated("chen.yaml", "  kind: proof\n  tracks: [algebra]\n  level: 4", "  kind: proof\n  statement: Prove that a^4+b^4+c^4 >= abc(a+b+c).\n  tracks: [algebra]\n  level: 4"))).toMatch(/statement/);
  });
});

describe("content validation rejects, naming the problem", () => {
  it("duplicate problem ids across files", () => {
    const f = files();
    f["/content/problems/dup.yaml"] = "source: chen\nproblems:\n  - { id: chen-otis-22, source: chen, label: Again, where: \"https://web.evanchen.cc/textbooks/OTIS-Excerpts.pdf\", kind: proof, tracks: [algebra], level: 4, rating: 1500, hints: [a, b, c] }\n";
    expect(errorsOf(f)).toMatch(/duplicate problem id chen-otis-22/);
  });

  it("a rating outside its level's window", () => {
    expect(errorsOf(mutated("chen.yaml", /(id: chen-otis-22[\s\S]*?rating: )1525/, "$11700"))).toMatch(/chen-otis-22: prior 1700 is outside level 4's window 1375-1525/);
  });

  it("two hints where three are required", () => {
    const f = mutated("chen.yaml", /(id: chen-otis-22[\s\S]*?)  - Use AM-GM on 2a\^4[^\n]*\n/, "$1");
    expect(errorsOf(f)).toMatch(/hints/);
  });

  it("a problem in a track that has no node at its level", () => {
    expect(errorsOf(mutated("zhao.yaml", /(id: zhao-a34-analysis-05[\s\S]*?level: )5/, "$14"))).toMatch(/zhao-a34-analysis-05: analysis has no node at level 4/);
  });

  it("an unknown technique on a problem and an unknown problem on a ladder", () => {
    expect(errorsOf(mutated("chen.yaml", /(id: chen-otis-22[\s\S]*?techniques: \[)am-gm/, "$1am-gmm"))).toMatch(/unknown technique "am-gmm"/);
    expect(errorsOf(mutated("techniques.yaml", "apply: [aime-2008-ii-3,", "apply: [aime-2008-ii-99,"))).toMatch(/ladder.apply names unknown problem aime-2008-ii-99/);
  });

  it("an id that does not match its source, and a file whose source differs from its problems", () => {
    expect(errorsOf(mutated("putnam.yaml", "id: putnam-2019-a1", "id: aime-2019-a1"))).toMatch(/id must start with "putnam-"/);
    expect(errorsOf(mutated("putnam.yaml", "source: putnam\nproblems:", "source: aime\nproblems:"))).toMatch(/has source putnam but the file is for aime/);
  });

  it("a roadmap with the wrong nodes absent or a node missing", () => {
    expect(errorsOf(mutated("roadmap.yaml", /(- track: analysis\n    level: 1\n)    absent: true\n/, "$1"))).toMatch(/analysis:1 must be marked absent/);
    expect(errorsOf(mutated("roadmap.yaml", /  - track: algebra\n    level: 6\n[\s\S]*?(?=  - track:)/, ""))).toMatch(/missing node algebra:6/);
  });

  it("a problem with neither a rating nor a difficulty", () => {
    expect(errorsOf(mutated("chen.yaml", /(id: chen-otis-22[\s\S]*?)  rating: 1525\n/, "$1"))).toMatch(/rating prior or an AoPS difficulty/);
  });

  it("reports every problem together", () => {
    const f = mutated("chen.yaml", /(id: chen-otis-22[\s\S]*?rating: )1525/, "$11700");
    f[key("techniques.yaml")] = (f[key("techniques.yaml")] ?? "").replace("apply: [aime-2008-ii-3,", "apply: [aime-2008-ii-99,");
    expect(errorsOf(f).split("\n")).toHaveLength(2);
  });

  it("a placement set naming an unknown problem", () => {
    expect(errorsOf(mutated("roadmap.yaml", /(placement:\n\s+- )(\S+)/, "$1own-nope-99"))).toMatch(/placement.*own-nope-99/);
  });

  it("a placement set repeating a problem", () => {
    expect(errorsOf(mutated("roadmap.yaml", /(placement:\n\s+- )(\S+)(\n\s+- )(\S+)/, "$1$2$3$2"))).toMatch(/placement repeats a problem/);
  });

  it("a week described twice", () => {
    expect(errorsOf(mutated("roadmap.yaml", /- week: 2\b/, "- week: 1"))).toMatch(/a week is described twice/);
  });
});
