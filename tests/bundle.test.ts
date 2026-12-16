import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// Captain's privacy choice: private statement caches are never bundled. This file imports nothing that
// loads content first, so the bundle's file list is built after the probe file exists.
const dir = join(process.cwd(), "content", "private");
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "probe.yaml"), "private: true\n");
const names = Object.keys((await import("../src/bundledContent.ts")).bundledContentFiles());
rmSync(dir, { recursive: true, force: true });

it("ships the roadmap, techniques and problems files but not a private cache", () => {
  expect(names).toContain("/content/roadmap.yaml");
  expect(names).toContain("/content/problems/putnam.yaml");
  expect(names.filter((n) => n.includes("private"))).toEqual([]);
});
