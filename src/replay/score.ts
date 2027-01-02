import type { BlockingItem, KnownItem, Review, ReviewCase } from "./replay.ts";

export interface Score {
  readonly known: number;
  readonly missed: readonly KnownItem[];
  /** Blocking items that match nothing known: false blockers, or real bugs that the case should list. */
  readonly extra: readonly BlockingItem[];
  readonly turns: number;
  readonly cost: number;
  readonly failed?: string;
}

/** Compares a review with what its role should have found. */
export function scoreOf({ finds }: ReviewCase, role: string, review: Review): Score {
  const mine = finds.filter(({ by }) => by.includes(role));
  const { blocking, turns, cost, failed } = review;
  return {
    known: mine.length,
    missed: mine.filter((known) => !blocking.some((item) => matches(known, item))),
    // An item that only the other reviewer, or nobody, had to find isn't a false blocker.
    extra: blocking.filter((item) => !finds.some((known) => matches(known, item))),
    turns,
    cost,
    ...(failed !== undefined && { failed }),
  };
}

/** Whether a review's item is this known one. */
export const matches = (known: KnownItem, { file, problem }: BlockingItem): boolean =>
  new RegExp(known.in).test(file) && new RegExp(known.words, "is").test(problem);

/** One line for a score, or for the sum of several. */
export function scoreLine(name: string, scores: readonly Score[]): string {
  const sum = (of: (score: Score) => number) => scores.reduce((total, score) => total + of(score), 0);
  const known = sum((score) => score.known);
  const failed = scores.filter((score) => score.failed !== undefined).length;
  return (
    `${name}: found ${known - sum((score) => score.missed.length)} of ${known}, ` +
    `${sum((score) => score.extra.length)} extra, ${sum((score) => score.turns)} turns, ` +
    `$${sum((score) => score.cost).toFixed(2)}${failed > 0 ? `, ${failed} without a verdict` : ""}`
  );
}
