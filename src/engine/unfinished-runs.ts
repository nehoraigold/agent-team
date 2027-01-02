import type { Stage } from "../catalog/catalog.ts";
import type { TimelineEvent } from "../github/issues.ts";
import { AUTOMATION, ENTRY_POINTS, header } from "../protocol/protocol.ts";
import type { EngineContext } from "./context.ts";

const UNFINISHED = `**[${AUTOMATION}] Unfinished run`;

/**
 * Counts a run that ended with its issue in "working", after the issue went back to "to do". Below the limit it
 * runs the pipeline again at once; at the limit it asks the owner, so a role that keeps stopping can't loop.
 */
export class UnfinishedRuns {
  private readonly context: EngineContext;

  constructor(context: EngineContext) {
    this.context = context;
  }

  /** runUrl links the run that didn't finish, when it's known. */
  async record(stage: Stage, issue: number, reason: string, runUrl?: string): Promise<void> {
    const { github, statuses, team } = this.context;
    const role = team.roleOf(stage);
    const limit = team.catalog.limits.unfinishedRuns;
    const count = unfinishedSinceOwner(await github.timeline.events(issue), team.catalog.trust.engine) + 1;
    const line = `${UNFINISHED} (${count} of ${limit}): ${reason}.**${runUrl ? ` [Run](${runUrl})` : ""}`;
    this.context.log(`::error::The ${role.title} ended without finishing #${issue}: ${reason}.`);
    if (count < limit) {
      await github.issues.comment(issue, `${line} Retrying now.`);
      await github.actions.dispatch(ENTRY_POINTS.pipeline);
      return;
    }
    await github.issues.comment(issue, line);
    await statuses.set(issue, `${role.handle}: asking owner`);
    await github.issues.comment(
      issue,
      `${header(AUTOMATION, "Needs human")} The ${role.title} keeps stopping before it finishes this ` +
        `issue. Split it (recommended), or reply to allow ${limit} more runs. Any reply restarts it.`,
    );
  }
}

/** Unfinished-run comments since the owner last answered a question on the issue. */
export function unfinishedSinceOwner(events: readonly TimelineEvent[], engine: string): number {
  let count = 0;
  for (const event of events) {
    if (event.kind === "unlabeled" && event.label?.endsWith(": asking owner")) count = 0;
    else if (event.kind === "commented" && event.actor === engine && event.body?.startsWith(UNFINISHED)) count++;
  }
  return count;
}
