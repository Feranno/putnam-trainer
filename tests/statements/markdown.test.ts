import { describe, expect, it } from "vitest";
import { mathProblems, renderMarkdown } from "../../src/statements/markdown.ts";

// Task words: "converts each statement to Markdown with KaTeX math ... lets the trainer show it".
describe("rendering a statement", () => {
  it("renders inline and display math with KaTeX", () => {
    const html = renderMarkdown("Let $x^2 = 4$.\n\n$$\n\\sum_{k=1}^n k\n$$");
    expect(html.match(/class="katex"/g)).toHaveLength(2);
    expect(html).toContain("katex-display");
    expect(html).toContain('<annotation encoding="application/x-tex">x^2 = 4</annotation>');
  });

  it("never passes HTML from the text through", () => {
    const html = renderMarkdown('Is a < b and <script>alert(1)</script> and <img src=x onerror=1>?');
    expect(html).toBe("<p>Is a &lt; b and &lt;script&gt;alert(1)&lt;/script&gt; and &lt;img src=x onerror=1&gt;?</p>");
  });

  it("keeps HTML-looking text inside math as math source", () => {
    const html = renderMarkdown("Take $a<b$.");
    expect(html).not.toContain("<b>");
    expect(html).toContain('<annotation encoding="application/x-tex">a&lt;b</annotation>');
  });

  it("applies emphasis, strong text and escapes", () => {
    expect(renderMarkdown("A *lucky* and **prime** number, 2\\*3 and a\\_b.")).toBe("<p>A <em>lucky</em> and <strong>prime</strong> number, 2*3 and a_b.</p>");
  });

  it("renders a list whose item holds display math as one item", () => {
    const html = renderMarkdown("- (i) first\n- (ii) second\n\n  $$\n  x\n  $$\n- (iii) third");
    expect(html.match(/<li>/g)).toHaveLength(3);
    expect(html.match(/<ul>/g)).toHaveLength(1);
    expect(html.indexOf("katex-display")).toBeGreaterThan(html.indexOf("(ii)"));
    expect(html.indexOf("katex-display")).toBeLessThan(html.indexOf("(iii)"));
  });

  it("ends a bulleted list where a numbered one starts, and the reverse", () => {
    expect(renderMarkdown("- a\n- b\n1. c\n2. d\n- e")).toBe("<ul><li><p>a</p></li><li><p>b</p></li></ul>\n<ol><li><p>c</p></li><li><p>d</p></li></ol>\n<ul><li><p>e</p></li></ul>");
  });

  it("keeps one emphasis open across a math span", () => {
    expect(renderMarkdown("*see $x$ here*")).toMatch(/^<p><em>see <span class="katex">.*<\/span> here<\/em><\/p>$/s);
  });

  it("numbers an ordered list", () => {
    expect(renderMarkdown("1. one\n2. two")).toBe("<ol><li><p>one</p></li><li><p>two</p></li></ol>");
  });

  it("shows math that KaTeX rejects as its source instead of failing the page", () => {
    expect(renderMarkdown("Bad $\\notacommand$ here.")).toBe("<p>Bad <code>$\\notacommand$</code> here.</p>");
  });

  it("shows an unclosed dollar sign as text", () => {
    expect(renderMarkdown("Costs $5 today")).toBe("<p>Costs $5 today</p>");
  });
});

describe("checking math", () => {
  it("reports an unknown command and an unclosed span, and passes good math", () => {
    expect(mathProblems("Fine $a+b$ and $$\\frac{1}{2}$$.")).toEqual([]);
    expect(mathProblems("Bad $\\notacommand$.")).toEqual([expect.stringContaining("Undefined control sequence: \\notacommand")]);
    expect(mathProblems("Open $x")).toEqual(["unclosed $ at 5"]);
  });
});
