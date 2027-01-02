import type { Stage } from "../catalog/catalog.ts";
import { isBranchFor } from "../protocol/protocol.ts";
import { formatStatus } from "../status/status.ts";
import type { EngineContext } from "./context.ts";
import { unfinishedReason, type RunOutcome } from "./run-outcome.ts";
import { UnfinishedRuns } from "./unfinished-runs.ts";

/**
 * After an agent's run on an issue: a run that left the issue in "<handle>: working" didn't finish.
 * It goes back to "to do" and runs again at once, until the limit of unfinished runs, when the owner decides.
 * A builder that opened a PR for the issue finished, so its issue moves to "in review".
 */
export class Finish {
  private readonly context: EngineContext;
  private readonly unfinished: UnfinishedRuns;

  constructor(context: EngineContext) {
    this.context = context;
    this.unfinished = new UnfinishedRuns(context);
  }

  /** Whether the run finished. */
  async run(stage: Stage, issue: number, outcome: RunOutcome, runUrl: string): Promise<boolean> {
    const { github, log, statuses, team, vocabulary } = this.context;
    const role = team.roleOf(stage);
    const current = await github.issues.get(issue);
    const status = vocabulary.find(current.labels).map(formatStatus);
    if (!current.open || !status.includes(`${role.handle}: working`)) {
      log(`#${issue} moved on (${status.join(", ") || "no status"}).`);
      return true;
    }
    if (role.builds && (await this.hasPr(issue))) {
      await statuses.set(issue, "in review");
      return true;
    }
    await statuses.set(issue, `${role.handle}: to do`);
    const unfinished = unfinishedReason(outcome);
    if (!unfinished.counts) log(`::warning::The ${role.title}'s run on #${issue} failed: ${unfinished.reason}.`);
    else await this.unfinished.record(stage, issue, unfinished.reason, runUrl);
    return false;
  }

  private async hasPr(issue: number): Promise<boolean> {
    const prs = await this.context.github.pulls.listOpen();
    return prs.some((pr) => pr.closes.includes(issue) || (!pr.fromFork && isBranchFor(pr.headRef, issue)));
  }
}
