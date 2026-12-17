import { loadContent, type Content } from "./content.ts";

// An allowlist, not a recursive glob: a private statement cache under content/private/ must never reach a build.
const files = import.meta.glob(["/content/roadmap.yaml", "/content/techniques.yaml", "/content/references.yaml", "/content/exams.yaml", "/content/problems/*.yaml"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** Content shipped in the repo, validated when first read. */
export function bundledContent(): Content {
  return loadContent(files);
}

export const bundledContentFiles = (): Record<string, string> => ({ ...files });
