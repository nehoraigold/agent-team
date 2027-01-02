import type { WorkflowRun } from "../github/actions.ts";
import { ENTRY_POINTS } from "../protocol/protocol.ts";
import type { EngineContext } from "./context.ts";
import { judgeRuns } from "./failed-runs.ts";

/** GitHub re-runs no run that was created longer ago than this. */
export const RERUN_LIMIT_DAYS = 30;

/** Re-runs a PR's reviewers that haven't approved, where no new commit will do it. */
export interface ReviewRerun {
  rerun(pr: number): Promise<void>;
}

/**
 * Re-runs the failed jobs of a PR's newest review run: when the owner answers a reviewer's question, and when the
 * builder settled the feedback without a commit. A reviewer that didn't approve ended with a failed job; without
 * this, it would wait for the sweep.
 * The retry limit never stops this re-run, but GitHub counts it as an attempt, which the sweep's limit then sees.
 * It runs nothing if a newer commit or a reviewer's "changes requested" made the run moot. A run that is still
 * going can't be re-run yet, so it is left to the sweep.
 */
export class RerunReviews implements ReviewRerun {
  private readonly context: EngineContext;
  private readonly rerunnableSince: string;

  /** rerunnableSince: when the oldest run that GitHub still re-runs was created, ISO 8601. */
  constructor(context: EngineContext, rerunnableSince: string) {
    this.context = context;
    this.rerunnableSince = rerunnableSince;
  }

  async rerun(number: number): Promise<void> {
    const { github, log } = this.context;
    const pr = (await github.pulls.listOpen()).find((open) => open.number === number);
    if (!pr) return log(`PR #${number} isn't open, so nobody reviews it again.`);
    const runs = await github.actions.runsFor(ENTRY_POINTS.review, pr.headRef);
    const judged = judgeRuns(runs, [pr], "review", Number.POSITIVE_INFINITY).filter(
      ({ run }) => run.conclusion === "failure" || isUnfinished(run),
    );
    const needed = judged.find(({ verdict }) => verdict === "retry")?.run;
    const reason = needed ? this.tooOld(needed) : (judged[0]?.verdict ?? "no failed review run found");
    if (!needed || reason) return log(`PR #${number}: the reviewers run again with its next commit (${reason}).`);
    const name = `${ENTRY_POINTS.review} run ${needed.id}`;
    if (isUnfinished(needed))
      return log(
        `PR #${number}: ${name} is still going; if it fails, the next sweep retries it, within the retry limit.`,
      );
    await github.actions.rerunFailed(needed.id);
    log(`PR #${number}: re-ran the reviewers that were waiting (${name}).`);
  }

  private tooOld({ id, createdAt }: WorkflowRun): string | undefined {
    if (createdAt >= this.rerunnableSince) return undefined;
    return `run ${id} is from ${createdAt}, and GitHub re-runs nothing older than ${RERUN_LIMIT_DAYS} days`;
  }
}

function isUnfinished(run: WorkflowRun): boolean {
  return run.status !== "completed";
}
