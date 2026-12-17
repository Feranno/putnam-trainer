import { stringify } from "yaml";
import { CONTEST_PROBLEMS, HAT_CONTEST, HATS, CORE_TRACKS, CONTEST_MINUTES, priorRating, type Contest, type Hat } from "../src/rules.ts";

/** AoPS difficulty of slot `n` on a paper, from the section ranges the content spec gives: a straight line inside each range. */
export function slotDifficulty(contest: Contest, n: number): number {
  const line = (from: number, to: number, lo: number, hi: number, at: number): number => (from === to ? lo : lo + ((hi - lo) * (at - from)) / (to - from));
  if (contest === "amc8") return n <= 12 ? line(1, 12, 1, 1.5, n) : line(13, 25, 1.25, 2.5, n);
  if (contest === "amc12") return n <= 10 ? line(1, 10, 1, 2, n) : n <= 20 ? line(11, 20, 2.5, 3.5, n) : line(21, 25, 3, 5, n);
  if (contest === "aime") return n <= 5 ? line(1, 5, 1.5, 3, n) : n <= 9 ? line(6, 9, 3, 4.5, n) : n <= 12 ? line(10, 12, 4.5, 5.5, n) : line(13, 15, 5.5, 6.5, n);
  const slot = ((n - 1) % 6) + 1;
  return slot <= 2 ? 7 : slot <= 4 ? 8 : 9;
}

const levelOfPrior = (prior: number): number => Math.max(1, Math.min(9, Math.ceil((prior - 925) / 150)));

export interface FixturePaper {
  id: string;
  hat: Hat;
  problemIds: string[];
}

/** Two papers per hat (a and b), with realistic slot priors: the content the engine tests take exams on. */
export function examFixture(): { papers: FixturePaper[]; files: Record<string, string> } {
  const papers: FixturePaper[] = [];
  const problems: Record<string, unknown>[] = [];
  const yamlPapers: Record<string, unknown>[] = [];
  for (const hat of HATS) {
    const contest = HAT_CONTEST[hat];
    for (const form of ["a", "b"]) {
      const id = `exam-${contest}-${form}`;
      const ids: string[] = [];
      for (let n = 1; n <= CONTEST_PROBLEMS[contest]; n++) {
        const pid = `own-${id}-${String(n).padStart(2, "0")}`;
        const prior = priorRating(slotDifficulty(contest, n));
        ids.push(pid);
        problems.push({
          id: pid,
          source: "own",
          label: `${contest} ${form} problem ${n}`,
          where: "test",
          kind: contest === "putnam" ? "proof" : "answer",
          ...(contest === "putnam" ? {} : { answer: "1" }),
          tracks: [CORE_TRACKS[n % 4]],
          level: levelOfPrior(prior),
          rating: prior,
          exam: true,
        });
      }
      papers.push({ id, hat, problemIds: ids });
      yamlPapers.push({ id, hat, contest, minutes: CONTEST_MINUTES[contest], problemIds: ids });
    }
  }
  return {
    papers,
    files: {
      "/content/problems/exam.yaml": stringify({ source: "own", problems }),
      "/content/exams.yaml": stringify({ papers: yamlPapers }),
    },
  };
}
