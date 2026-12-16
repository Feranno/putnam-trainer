import { loadContent, type Content } from "./content.ts";

const files = import.meta.glob("/content/**/*.yaml", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** Content shipped in the repo, validated when first read. */
export function bundledContent(): Content {
  return loadContent(files);
}

export const bundledContentFiles = (): Record<string, string> => ({ ...files });
