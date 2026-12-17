// Invented problems in the layout of the archive's yearly files. The real text is MAA copyright and is never
// committed, so these use the same commands and label styles with wording of our own.
const LABELS_AB = ["A1", "A2", "A3", "A4", "A5", "A6", "B1", "B2", "B3", "B4", "B5", "B6"];
const LABELS_AD = ["A1", "A2", "A3", "B1", "B2", "B3", "C1", "C2", "C3", "D1", "D2", "D3"];

export interface FileOptions {
  year: number;
  /** The date line in \title, which names the year the exam was held. */
  heldIn?: number;
  labels?: string[];
  /** Print labels as the 1985-1993 files do: A--1. */
  dashed?: boolean;
  /** Replaces the body of problems by label. */
  bodies?: Record<string, string>;
  preamble?: string;
  /** Text placed right after \\begin{document}, as the 1991 file places its macros. */
  afterBegin?: string;
  /** Raw text placed between \\begin{itemize} and the first problem. */
  beforeFirst?: string;
}

export function texFile({ year, heldIn = year, labels, dashed = false, bodies = {}, preamble = "", afterBegin = "", beforeFirst = "" }: FileOptions): string {
  const ls = labels ?? (year >= 2026 ? LABELS_AD : LABELS_AB);
  const items = ls.map((l) => `\\item[${dashed ? `${l[0]}--${l.slice(1)}` : l}]\n${bodies[l] ?? `Find the number of subsets of $\\{1,\\dots,${l.charCodeAt(0) + Number(l[1])}\\}$ that contain no two consecutive integers.\n`}`);
  return `\\documentclass[amssymb,twocolumn,pra,10pt,aps]{revtex4-1}
\\usepackage{mathptmx,amsmath}
${preamble}
\\begin{document}
${afterBegin}
\\title{The Test Competition \\\\
    Saturday, December 7, ${heldIn}}
\\maketitle

\\begin{itemize}
${beforeFirst}
${items.join("\n\n")}

\\end{itemize}

\\end{document}
`;
}
