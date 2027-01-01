import { ENTRY_POINTS } from "../protocol/protocol.ts";
import type { EngineContext } from "./context.ts";
import { judgeFailedRuns } from "./failed-runs.ts";

/** Re-runs a PR's reviewers, where the owner's answer unblocks them. */
export interface ReviewRerun {
  rerun(pr: number): Promise<void>;
}

/**
 * Re-runs the failed jobs of a PR's newest review run, when the owner answers a reviewer's question on it. A
 * reviewer that asked ended without approving, so its job failed; without this, it would wait for the sweep.
 * The owner's answer isn't a retry, so it ignores the retry limit. It runs nothing if a newer commit or a
 * reviewer's "changes requested" made the run moot.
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
    const judged = judgeFailedRuns(runs, prs, "review", Number.POSITIVE_INFINITY).filter((run) => run.pr === pr);
    const rerun = judged.find((run) => run.verdict === "retry");
    if (!rerun) {
      const why = judged[0]?.verdict ?? "no failed review run found";
      return log(`PR #${pr}: the reviewers run again with its next commit (${why}).`);
    }
    await github.actions.rerunFailed(rerun.run.id);
    log(`PR #${pr}: re-ran the reviewers that were waiting (${ENTRY_POINTS.review} run ${rerun.run.id}).`);
  }
}
