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

// Spec: "nine levels on the AoPS ladder, 46 nodes: 36 core plus analysis and linear algebra at L5-L9"; "about 30 technique cards".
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

  it("has about thirty technique cards, each with a verb trigger and four ladder rungs", () => {
    expect(c.techniques).toHaveLength(30);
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

  it("derives a rating from difficulty with the AoPS prior", () => {
    expect(c.problems.find((p) => p.id === "own-alg-03")?.rating).toBe(1675); // difficulty 5.5
    expect(c.problems.find((p) => p.id === "putnam-2019-a1")?.rating).toBe(1900); // difficulty 7
  });

  it("stores no Putnam statement text", () => {
    expect(c.problems.filter((p) => p.source === "putnam" && p.statement)).toEqual([]);
  });
});

describe("content validation rejects, naming the problem", () => {
  it("duplicate problem ids across files", () => {
    const f = files();
    f["/content/problems/dup.yaml"] = "source: own\nproblems:\n  - { id: own-alg-01, source: own, label: Again, where: x, kind: answer, tracks: [algebra], level: 1, rating: 1200 }\n";
    expect(errorsOf(f)).toMatch(/duplicate problem id own-alg-01/);
  });

  it("a rating outside its level's window", () => {
    expect(errorsOf(mutated("own.yaml", "rating: 1350", "rating: 1700"))).toMatch(/own-alg-02: prior 1700 is outside level 3's window 1225-1375/);
  });

  it("two hints where three are required", () => {
    const f = mutated("own.yaml", "      - Multiply the three bounds and use abc = 1; check equality at a = b = c = 1.\n", "");
    expect(errorsOf(f)).toMatch(/hints/);
  });

  it("a problem in a track that has no node at its level", () => {
    expect(errorsOf(mutated("own.yaml", /(id: own-ana-01[\s\S]*?level: )5/, "$14"))).toMatch(/own-ana-01: analysis has no node at level 4/);
  });

  it("an unknown technique on a problem and an unknown problem on a ladder", () => {
    expect(errorsOf(mutated("own.yaml", /(id: own-am-gm-01[\s\S]*?techniques: \[)am-gm/, "$1am-gmm"))).toMatch(/unknown technique "am-gmm"/);
    expect(errorsOf(mutated("techniques.yaml", "apply: [own-am-gm-01,", "apply: [own-am-gm-99,"))).toMatch(/ladder.apply names unknown problem own-am-gm-99/);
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
    expect(errorsOf(mutated("own.yaml", "    rating: 1350\n", ""))).toMatch(/rating prior or an AoPS difficulty/);
  });

  it("reports every problem together", () => {
    const f = mutated("own.yaml", "rating: 1350", "rating: 1700");
    f[key("techniques.yaml")] = (f[key("techniques.yaml")] ?? "").replace("apply: [own-am-gm-01,", "apply: [own-am-gm-99,");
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
