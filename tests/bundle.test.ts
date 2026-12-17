import preact from "@preact/preset-vite";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite";
import { afterAll, expect, it } from "vitest";

// Captain's privacy choice: a private statement cache is never bundled. The build runs on a disposable
// copy of the sources, so the real content/private folder is never read, written or deleted.
const root = mkdtempSync(join(tmpdir(), "putnam-bundle-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

it("bundles the public content files and leaves a private cache out", async () => {
  cpSync(join(process.cwd(), "src"), join(root, "src"), { recursive: true });
  symlinkSync(join(process.cwd(), "node_modules"), join(root, "node_modules"));
  for (const dir of ["content/problems", "content/private/statements"]) mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, "content/roadmap.yaml"), "public-roadmap-marker: 1\n");
  writeFileSync(join(root, "content/techniques.yaml"), "public-techniques-marker: 1\n");
  writeFileSync(join(root, "content/problems/a.yaml"), "public-problems-marker: 1\n");
  writeFileSync(join(root, "content/private/statements.yaml"), "private-statement-marker: 1\n");
  // The importer's real cache path: the page must reach it only through the local server, never in a build.
  writeFileSync(join(root, "content/private/statements/statements.json"), '{"private-cache-marker":1}\n');
  writeFileSync(join(root, "content/problems/private.yaml.bak"), "bak-marker: 1\n");

  const out = (await build({
    root,
    logLevel: "silent",
    configFile: false,
    plugins: [preact()],
    build: { write: false, minify: false, lib: { entry: { content: join(root, "src/bundledContent.ts"), page: join(root, "src/main.tsx") }, formats: ["es"], cssFileName: "page" } },
  })) as { output: { type: string; code?: string }[] }[];
  const code = out.flatMap((o) => o.output).map((c) => c.code ?? "").join("\n");
  expect(code).toContain("public-roadmap-marker");
  expect(code).toContain("public-techniques-marker");
  expect(code).toContain("public-problems-marker");
  expect(code).not.toContain("private-statement-marker");
  expect(code).not.toContain("private-cache-marker");
  expect(code).not.toContain("bak-marker");
}, 60_000);
