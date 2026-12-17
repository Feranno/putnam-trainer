import { parse, stringify } from "yaml";
import { bundledContentFiles } from "../src/bundledContent.ts";
import { loadContent, type Content } from "../src/content.ts";

/**
 * The shipped content with prerequisite edges, for screens that need a technique graph: am-gm has two level-1 answer
 * problems for its lesson, and smoothing needs am-gm. The shipped techniques have no edges until the roadmap content
 * lands, so lessons, quizzes and reviews stay empty without this fixture.
 */
export function graphContent(): Content {
  const files = bundledContentFiles();
  const key = Object.keys(files).find((k) => k.endsWith("techniques.yaml")) as string;
  const doc = parse(files[key] as string) as { techniques: { id: string; level?: number; prerequisites?: string[]; ladder: { apply: string[]; choose: string[] }}[] };
  for (const t of doc.techniques) {
    // The shipped ladders hold no level 1-2 exercise for these two, so the fixture teaches them at level 1 with its own.
    if (t.id === "am-gm" || t.id === "smoothing") (t as { level?: number }).level = 1;
    if (t.id === "am-gm") {
      t.ladder.apply = ["own-fx-1", "own-fx-2"];
      t.ladder.choose = ["own-fx-1"];
    }
    if (t.id === "smoothing") {
      t.prerequisites = ["am-gm"];
      t.ladder.apply = ["own-fx-1", "own-fx-2"];
    }
  }
  files[key] = stringify(doc);
  const fx = {
    source: "own",
    problems: [
      { id: "own-fx-1", source: "own", label: "Sum of a number and its reciprocal", where: "test", kind: "answer", answer: "2", tracks: ["algebra"], level: 1, rating: 1000, techniques: ["am-gm"], hints: ["Compare $x$ and $1/x$.", "Use $(\\sqrt x - 1/\\sqrt x)^2 \\ge 0$.", "Equality at $x=1$."] },
      { id: "own-fx-2", source: "own", label: "Sum of two squares and a product", where: "test", kind: "answer", answer: "4", tracks: ["algebra"], level: 1, rating: 1020, techniques: ["am-gm"] },
    ],
  };
  files["/content/problems/fixture.yaml"] = stringify(fx);
  return loadContent(files);
}
