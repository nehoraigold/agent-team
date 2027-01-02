import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReviewCase, ReviewCases, Reviewer, Snapshots } from "./replay.ts";
import { scoreLine, scoreOf, type Score } from "./score.ts";

/** Runs past reviews again and prints how each did. Nothing it runs can reach GitHub. */
export class ReplayReviews {
  private readonly snapshots: Snapshots;
  private readonly reviewer: Reviewer;
  private readonly log: (line: string) => void;

  constructor(snapshots: Snapshots, reviewer: Reviewer, log: (line: string) => void) {
    this.snapshots = snapshots;
    this.reviewer = reviewer;
    this.log = log;
  }

  /** Runs every case once per pass, and sums each pass, so two passes show how much scores vary by chance. */
  async run({ cases, reviewers }: ReviewCases, passes: number): Promise<void> {
    for (let pass = 1; pass <= passes; pass++) {
      const scores: Score[] = [];
      for (const reviewCase of cases) scores.push(...(await this.replay(reviewCase, reviewers)));
      this.log(scoreLine(`Pass ${pass} of ${passes}`, scores));
    }
  }

  private async replay(reviewCase: ReviewCase, reviewers: readonly string[]): Promise<readonly Score[]> {
    const folder = await mkdtemp(join(tmpdir(), `replay-${reviewCase.pr}-`));
    try {
      await this.snapshots.write(reviewCase, folder);
      const reviews = await Promise.all(reviewers.map((role) => this.reviewer.review({ reviewCase, role, folder })));
      const scores = reviews.map((review, i) => scoreOf(reviewCase, reviewers[i]!, review));
      scores.forEach((score, i) => this.report(`#${reviewCase.pr} ${reviewers[i]}`, score));
      return scores;
    } finally {
      await rm(folder, { recursive: true });
    }
  }

  private report(name: string, score: Score): void {
    this.log(scoreLine(name, [score]));
    if (score.failed !== undefined) this.log(`  no verdict: ${score.failed}`);
    for (const { what } of score.missed) this.log(`  missed: ${what}`);
    for (const { file, problem } of score.extra) this.log(`  extra: ${file}: ${problem.replaceAll("\n", " ")}`);
  }
}
