import type { Role, Stage } from "../catalog/catalog.ts";
import type { TimelineEvent } from "../github/issues.ts";
import { AUTOMATION, ENTRY_POINTS, header, isBranchFor } from "../protocol/protocol.ts";
import { formatStatus } from "../status/status.ts";
import type { EngineContext } from "./context.ts";
import { unfinishedReason, type RunOutcome } from "./run-outcome.ts";

const UNFINISHED = header(AUTOMATION, "Unfinished run");
/** What every unfinished-run comment starts with, including those posted before the header had its colon. */
const UNFINISHED_PREFIX = `**[${AUTOMATION}] Unfinished run`;

/**
 * After an agent's run on an issue: a run that left the issue in "<handle>: working" didn't finish.
 * It goes back to "to do" and runs again at once, until the limit of unfinished runs, when the owner decides.
 * A run whose agent never started, or failed outside its control, isn't counted or retried at once.
 * A builder that opened a PR for the issue finished, so its issue moves to "in review".
 */
export class Finish {
  private readonly context: EngineContext;

  constructor(context: EngineContext) {
    this.context = context;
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
    switch (unfinished.kind) {
      case "not started":
        log(notStartedError(role, issue, runUrl));
        break;
      case "failed":
        log(`::warning::The ${role.title}'s run on #${issue} failed: ${unfinished.reason}.`);
        break;
      case "stopped":
        await this.countUnfinished(stage, issue, unfinished.reason, runUrl);
    }
    return false;
  }

  private async hasPr(issue: number): Promise<boolean> {
    const prs = await this.context.github.pulls.listOpen();
    return prs.some((pr) => pr.closes.includes(issue) || (!pr.fromFork && isBranchFor(pr.headRef, issue)));
  }

  private async countUnfinished(stage: Stage, issue: number, reason: string, runUrl: string): Promise<void> {
    const { github, statuses, team } = this.context;
    const limit = team.catalog.limits.unfinishedRuns;
    const count = unfinishedSinceOwner(await github.timeline.events(issue), team.catalog.trust.engine) + 1;
    const line = `${UNFINISHED} (${count} of ${limit}) ${reason}. [Run](${runUrl})`;
    this.context.log(`::error::The ${team.roleOf(stage).title} ended without finishing #${issue}: ${reason}.`);
    if (count < limit) {
      await github.issues.comment(issue, `${line} Retrying now.`);
      await github.actions.dispatch(ENTRY_POINTS.pipeline);
      return;
    }
    await github.issues.comment(issue, line);
    await statuses.set(issue, `${team.roleOf(stage).handle}: asking owner`);
    await github.issues.comment(
      issue,
      `${header(AUTOMATION, "Needs human")} The ${team.roleOf(stage).title} keeps stopping before it finishes this ` +
        `issue. Split it (recommended), or reply to allow ${limit} more runs. Any reply restarts it.`,
    );
  }
}

function notStartedError({ title, handle }: Role, issue: number, runUrl: string): string {
  return (
    `::error::The ${title} didn't start on #${issue}, so this run isn't counted. ` +
    `Read the failed step in the run log (${runUrl}), then check the setup: ` +
    "the Claude GitHub App is installed on this repo, CLAUDE_CODE_OAUTH_TOKEN is set, " +
    "and the entry point grants the permissions its template lists. " +
    `#${issue} is back in "${handle}: to do" for a later pipeline run.`
  );
}

/** Unfinished-run comments since the owner last answered a question on the issue. */
export function unfinishedSinceOwner(events: readonly TimelineEvent[], engine: string): number {
  let count = 0;
  for (const event of events) {
    if (event.kind === "unlabeled" && event.label?.endsWith(": asking owner")) count = 0;
    else if (event.kind === "commented" && event.actor === engine && event.body?.startsWith(UNFINISHED_PREFIX)) count++;
  }
  return count;
}
