import { describe, expect, it } from "vitest";
import { FIGURE_NOTE, parseYearTex } from "../../src/statements/tex.ts";
import { texFile } from "./texFixtures.ts";

// Task words: "Handle the 2026 A1-D3 numbering as well as A1-B6", "converts each statement to Markdown with
// KaTeX math keyed by problem id".
describe("problem ids and numbering", () => {
  it("keys an A1-B6 year by id, labelled as the competition prints it", () => {
    const got = parseYearTex(texFile({ year: 2019 }), 2019);
    expect(got.map((s) => s.id)).toEqual(["a1", "a2", "a3", "a4", "a5", "a6", "b1", "b2", "b3", "b4", "b5", "b6"].map((l) => `putnam-2019-${l}`));
    expect(got.map((s) => s.label)).toEqual(["A1", "A2", "A3", "A4", "A5", "A6", "B1", "B2", "B3", "B4", "B5", "B6"]);
  });

  it("reads the A--1 labels of the 1985-1993 files as A1", () => {
    const got = parseYearTex(texFile({ year: 1985, dashed: true }), 1985);
    expect(got.map((s) => s.id).slice(5, 8)).toEqual(["putnam-1985-a6", "putnam-1985-b1", "putnam-1985-b2"]);
  });

  it("reads 2026 as four sessions A1-D3", () => {
    const got = parseYearTex(texFile({ year: 2026 }), 2026);
    expect(got.map((s) => s.id)).toEqual(["a1", "a2", "a3", "b1", "b2", "b3", "c1", "c2", "c3", "d1", "d2", "d3"].map((l) => `putnam-2026-${l}`));
  });

  it("accepts the 2020 exam, held in February 2021, in the file dated 2021", () => {
    expect(parseYearTex(texFile({ year: 2020, heldIn: 2021 }), 2020)).toHaveLength(12);
  });

  it("takes the labels from the year: A1-D3 is refused for 2019 and A1-B6 for 2026", () => {
    expect(() => parseYearTex(texFile({ year: 2019, labels: ["A1", "A2", "A3", "B1", "B2", "B3", "C1", "C2", "C3", "D1", "D2", "D3"] }), 2019)).toThrow(/expected \[A1, A2, A3, A4, A5, A6, B1/);
    expect(() => parseYearTex(texFile({ year: 2026, labels: ["A1", "A2", "A3", "A4", "A5", "A6", "B1", "B2", "B3", "B4", "B5", "B6"] }), 2026)).toThrow(/expected \[A1, A2, A3, B1, B2, B3, C1/);
  });

  it("refuses an unknown top-level item or text ahead of A1 instead of skipping it", () => {
    expect(() => parseYearTex(texFile({ year: 2019, beforeFirst: "\\item[Z9] A stray problem.\n" }), 2019)).toThrow(/found problems \["Z9", A1/);
    expect(() => parseYearTex(texFile({ year: 2019, beforeFirst: "\\item An unlabelled item.\n" }), 2019)).toThrow(/"unlabelled item"/);
    expect(() => parseYearTex(texFile({ year: 2019, beforeFirst: "Some stray words.\n" }), 2019)).toThrow(/text before the first problem/);
  });

  it.each([
    ["a year with A1-B5 only", texFile({ year: 2019, labels: ["A1", "A2", "A3", "A4", "A5", "A6", "B1", "B2", "B3", "B4", "B5"] }), 2019, /found problems \[A1, A2, A3, A4, A5, A6, B1, B2, B3, B4, B5\], expected/],
    ["only six problems", texFile({ year: 2019, labels: ["A1", "A2", "A3", "B1", "B2", "B3"] }), 2019, /found problems \[A1, A2, A3, B1, B2, B3\], expected/],
    ["labels out of order", texFile({ year: 2019, labels: ["B1", "B2", "B3", "B4", "B5", "B6", "A1", "A2", "A3", "A4", "A5", "A6"] }), 2019, /found problems \[B1, B2, B3, B4, B5, B6, A1/],
    ["a file for another year", texFile({ year: 2018 }), 2019, /title names year 2018, expected 2019/],
    ["a page that is not TeX", "<html><title>Internet Archive: Temporarily Offline</title></html>", 2019, /not TeX/],
  ])("rejects %s", (_name, text, year, message) => {
    expect(() => parseYearTex(text, year)).toThrow(message);
  });

  it("names the year and problem when it meets a command it does not know", () => {
    const text = texFile({ year: 2019, bodies: { B2: "Let \\fancyword{x} be a number." } });
    expect(() => parseYearTex(text, 2019)).toThrow("Putnam 2019 B2: unsupported command \\fancyword");
  });
});

describe("converting a statement", () => {
  const one = (body: string, preamble = ""): { markdown: string; figure: boolean } => {
    const s = parseYearTex(texFile({ year: 2019, bodies: { A1: body }, preamble }), 2019)[0]!;
    return { markdown: s.markdown, figure: s.figure };
  };

  it("keeps inline math, folds line breaks and marks emphasis", () => {
    expect(one("Call $n$ \\emph{lucky} if\n$n^2+1$ is {\\bf prime} and \\textbf{odd}.").markdown).toBe("Call $n$ *lucky* if $n^2+1$ is **prime** and **odd**.");
  });

  it("turns display math into a $$ block between paragraphs", () => {
    expect(one("Evaluate\n\\[\n\\sum_{k=1}^{n} k^2.\n\\]\nShow the result is an integer.").markdown).toBe(
      "Evaluate\n\n$$\n\\sum_{k=1}^{n} k^2.\n$$\n\nShow the result is an integer.",
    );
  });

  it("keeps a $ inside \\mbox{} within one math span and turns \\mbox into \\text for KaTeX", () => {
    expect(one("Find $f(x)$ with $f(x) = 0 \\quad \\mbox{for all $x>1$}$.").markdown).toBe("Find $f(x)$ with $f(x) = 0 \\quad \\text{for all $x>1$}$.");
  });

  it("wraps align* in aligned and gather* in gathered", () => {
    expect(one("\\begin{align*}\na &= 1, \\\\\nb &= 2.\n\\end{align*}").markdown).toBe("$$\n\\begin{aligned}\na &= 1, \\\\\nb &= 2.\n\\end{aligned}\n$$");
    expect(one("\\begin{gather*}\na=1, b=2\n\\end{gather*}").markdown).toBe("$$\n\\begin{gathered}\na=1, b=2\n\\end{gathered}\n$$");
  });

  it("expands the file's own \\newcommand macros, whether they sit in the preamble or after \\begin{document}", () => {
    const want = "Let $\\mathbb{R}$ be the reals and $x \\in \\mathbb{R}^2$.";
    const body = "Let $\\RR$ be the reals and $x \\in \\RR^2$.";
    expect(one(body, "\\newcommand{\\RR}{\\mathbb{R}}").markdown).toBe(want);
    const late = parseYearTex(texFile({ year: 2019, bodies: { A1: body }, afterBegin: "\\newcommand{\\RR}{\\mathbb{R}}" }), 2019)[0]!;
    expect(late.markdown).toBe(want);
  });

  it("converts labelled and plain lists, and a list nested inside a labelled item", () => {
    const md = one("Consider the claims:\n\\begin{enumerate}\n\\item[(i)] $a>0$, and\n\\item[(ii)] $b>0$, where\n\\begin{itemize}\n\\item first\n\\item second\n\\end{itemize}\n\\end{enumerate}\nThen:\n\\begin{itemize}\n\\item one\n\\item two\n\\end{itemize}").markdown;
    expect(md).toBe("Consider the claims:\n\n- (i) $a>0$, and\n- (ii) $b>0$, where\n\n  - first\n  - second\n\nThen:\n\n- one\n- two");
  });

  it("keeps math in a subpart label", () => {
    expect(one("\\begin{enumerate}\n\\item[$(a_1)$] first\n\\end{enumerate}").markdown).toBe("- $(a_1)$ first");
  });

  it("numbers an unlabelled enumerate", () => {
    expect(one("\\begin{enumerate}\n\\item one\n\\item two\n\\end{enumerate}").markdown).toBe("1. one\n2. two");
  });

  it("drops comments but keeps an escaped percent sign", () => {
    expect(one("At most 40\\% of $x$ % this note is for the typesetter\nremain.").markdown).toBe("At most 40% of $x$ remain.");
  });

  it("escapes Markdown characters that appear in plain text", () => {
    expect(one("The words a*b and a_b and #1 appear.").markdown).toBe("The words a\\*b and a\\_b and \\#1 appear.");
  });

  it("puts a note where a picture belongs and flags the statement", () => {
    const got = one("Tile the shape shown.\n\\begin{center}\n\\includegraphics[width=6cm]{shape.png}\n\\end{center}\nCount the tilings.");
    expect(got.markdown).toBe(`Tile the shape shown.\n\n${FIGURE_NOTE}\n\nCount the tilings.`);
    expect(got.figure).toBe(true);
  });

  it("replaces a picture drawn inside a display with the same note", () => {
    const got = one("Use the tiles:\n\\[\n\\setlength{\\unitlength}{1sp}\n\\begin{picture}(10,10)\n\\put(0,0){\\line(1,0){5}}\n\\end{picture}\n\\]\nCover the board.");
    expect(got.markdown).toBe(`Use the tiles:\n\n${FIGURE_NOTE}\n\nCover the board.`);
  });

  it("turns a table into a KaTeX array and says which columns and rows each spanning heading covers", () => {
    const md = one("The weights:\n\\begin{center}\n\\begin{tabular}{|cc|ccc|}\n\\hline\n\\multicolumn{2}{|c|}{\\multirow{2}{*}{$w$}} & \\multicolumn{3}{|c|}{$b$} \\\\\n & & 1 & 2 & 3 \\\\\n$a$ & 0 & 4 & 5 & 6 \\\\\n\\hline\n\\end{tabular}\n\\end{center}").markdown;
    expect(md).toBe("The weights:\n\n$$\n\\begin{array}{|cc|ccc|}\n\\hline\nw &  & b &  &  \\\\\n & & 1 & 2 & 3 \\\\\na & 0 & 4 & 5 & 6 \\\\\n\\hline\n\\end{array}\n$$\n\n*[In the table, $w$ covers columns 1-2 and rows 1-2; $b$ covers columns 3-5.]*");
  });

  it("adds no table note when no heading spans", () => {
    expect(one("\\begin{tabular}{cc}\n$a$ & $b$ \\\\\n\\end{tabular}").markdown).toBe("$$\n\\begin{array}{cc}\na & b \\\\\n\\end{array}\n$$");
  });


  it("keeps an editor's footnote as a parenthetical note", () => {
    expect(one("Let $f_N$\\footnote{Corrected from $F_N$.} be given.").markdown).toBe("Let $f_N$ (note: Corrected from $F_N$.) be given.");
  });
});
