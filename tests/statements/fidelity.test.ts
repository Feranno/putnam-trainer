import { describe, expect, it } from "vitest";
import { renderMarkdown } from "../../src/statements/markdown.ts";
import { parseYearTex } from "../../src/statements/tex.ts";
import { texFile } from "./texFixtures.ts";

// Review finding "preserve-table-and-subpart-meaning": what a learner sees must keep what the TeX source says.
const TABLE = "Weights:\n\\begin{center}\n\\begin{tabular}{|cc|ccc|}\n\\hline\n\\multicolumn{2}{|c|}{\\multirow{2}{*}{$w(a,b)$}} & \\multicolumn{3}{|c|}{$b$} \\\\\n & & 1 & 2 & 3 \\\\\n$a$ & 0 & 4 & 5 & 6 \\\\\n\\hline\n\\end{tabular}\n\\end{center}\n\\begin{enumerate}\n\\item[$(a_1)$] first part\n\\item[(b)] second part\n\\end{enumerate}";

describe("a converted statement as rendered, against its source", () => {
  const html = renderMarkdown(parseYearTex(texFile({ year: 2019, bodies: { A1: TABLE } }), 2019)[0]!.markdown);

  it("draws the table array and one emphasised note naming what each heading covers", () => {
    expect(html).toContain('class="display"');
    expect(html).toContain('<annotation encoding="application/x-tex">\\begin{array}{|cc|ccc|}');
    expect(html).toContain("w(a,b)");
    expect(html).toMatch(/<p><em>\[In the table, <span class="katex">.*?w\(a,b\)<\/annotation>.*?covers columns 1-2 and rows 1-2; <span class="katex">.*?covers columns 3-5\.\]<\/em><\/p>/s);
  });

  it("keeps the math of a subpart label and the plain label as list items", () => {
    expect(html).toMatch(/<ul><li><p><span class="katex">.*?\(a_1\)<\/annotation>.*? first part<\/p><\/li><li><p>\(b\) second part<\/p><\/li><\/ul>/s);
  });
});
