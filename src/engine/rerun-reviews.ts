import type { WorkflowRun } from "../github/actions.ts";
import { ENTRY_POINTS } from "../protocol/protocol.ts";
import type { EngineContext } from "./context.ts";
import { judgeRuns } from "./failed-runs.ts";

/** Re-runs a PR's reviewers, where the owner's answer unblocks them. */
export interface ReviewRerun {
  rerun(pr: number): Promise<void>;
}

/**
 * Re-runs the failed jobs of a PR's newest review run, when the owner answers a reviewer's question on it. A
 * reviewer that asked ended without approving, so its job failed; without this, it would wait for the sweep.
 * The retry limit never stops this re-run, but GitHub counts it as an attempt, which the sweep's limit then sees.
 * It runs nothing if a newer commit or a reviewer's "changes requested" made the run moot. A run that is still
 * going can't be re-run yet, so it is left to the sweep.
 */
export class RerunReviews implements ReviewRerun {
  private readonly context: EngineContext;
  private readonly since: string;

  /** since: the oldest run to consider, ISO 8601. */
  constructor(context: EngineContext, since: string) {
    this.context = context;
    this.since = since;
  }

  async rerun(pr: number): Promise<void> {
    const { github, log } = this.context;
    const [runs, prs] = await Promise.all([
      github.actions.runs(ENTRY_POINTS.review, "pull_request", this.since),
      github.pulls.listOpen(),
    ]);
    const judged = judgeRuns(runs, prs, "review", Number.POSITIVE_INFINITY)
      .filter((judgment) => judgment.pr === pr)
      .filter(({ run }) => run.conclusion === "failure" || isUnfinished(run));
    const needed = judged.find(({ verdict }) => verdict === "retry")?.run;
    if (!needed) {
      const why = judged[0]?.verdict ?? "no failed review run found";
      return log(`PR #${pr}: the reviewers run again with its next commit (${why}).`);
    }
    const name = `${ENTRY_POINTS.review} run ${needed.id}`;
    if (isUnfinished(needed))
      return log(`PR #${pr}: ${name} is still going; if it fails, the next sweep retries it, within the retry limit.`);
    await github.actions.rerunFailed(needed.id);
    log(`PR #${pr}: re-ran the reviewers that were waiting (${name}).`);
  }
}

function isUnfinished(run: WorkflowRun): boolean {
  return run.status !== "completed";
}
