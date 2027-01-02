import type { Actions, WorkflowRun } from "../github/actions.ts";
import type { PullRequestSummary } from "../github/pull-requests.ts";

/** The calling repo's CI runs: the workflow that config ci.workflow names. */
export class CiRuns {
  private readonly actions: Pick<Actions, "runs" | "lastCommitAt">;
  private readonly workflow: string;

  constructor(actions: Pick<Actions, "runs" | "lastCommitAt">, workflow: string) {
    this.actions = actions;
    this.workflow = workflow;
  }

  /** The newest push run on the branch's latest commit. */
  async onBranch(branch: string): Promise<WorkflowRun | undefined> {
    const runs = await this.runsSince(branch, "push");
    return newest(runs.filter((run) => run.headBranch === branch));
  }

  /** The newest pull_request run on the PR's head commit. */
  async onPr(pr: PullRequestSummary): Promise<WorkflowRun | undefined> {
    // By commit, not by branch: a fork's branch may share its name with one of this repo's.
    const runs = await this.runsSince(pr.headSha, "pull_request");
    return newest(runs.filter((run) => run.headSha === pr.headSha));
  }

  private async runsSince(ref: string, event: string): Promise<readonly WorkflowRun[]> {
    return this.actions.runs(this.workflow, event, await this.actions.lastCommitAt(ref));
  }
}

/** Run ids only grow. */
function newest(runs: readonly WorkflowRun[]): WorkflowRun | undefined {
  return [...runs].sort((a, b) => b.id - a.id)[0];
}
