import type { WorkflowRun } from "../github/actions.ts";
import type { TimelineEvent } from "../github/issues.ts";
import { ENTRY_POINTS } from "../protocol/protocol.ts";
import type { EngineContext } from "./context.ts";
import type { Finish } from "./finish.ts";
import { CLAIMING_EVENTS } from "./pipeline-plan.ts";
import { LOST } from "./run-outcome.ts";

/**
 * Finishes for a run that ended before its Finish step could act, such as one whose runner was lost, so its
 * issue doesn't stay in "<handle>: working" for good. A run can only hold an issue claimed after it was created,
 * so an issue is stuck once no unfinished pipeline run was created at or before its claim. That leaves alone
 * an issue claimed by this sweep's own run, which is unfinished and older than the claims it makes. The
 * platform engineer works on the owner's machine, so its issues are never released.
 */
export class ReleaseStuck {
  private readonly context: EngineContext;
  private readonly finish: Finish;

  constructor(context: EngineContext, finish: Finish) {
    this.context = context;
    this.finish = finish;
  }

  /** since: how far back to look for runs. runsUrl: where the owner can look for the dead run. */
  async run(since: string, runsUrl: string): Promise<void> {
    const { github, log } = this.context;
    const working = await this.workingIssues();
    if (working.length === 0) return;
    const claims = await Promise.all(
      working.map(async ({ issue, stage, label }) => ({
        issue,
        stage,
        claimed: claimedAt(await github.timeline.events(issue), label),
      })),
    );
    // Runs are read after the claims: a run that ended in between has already moved its issue.
    const unfinished = await this.unfinishedRuns(since);
    for (const { issue, stage, claimed } of claims) {
      const holder = claimed === undefined ? undefined : unfinished.find((run) => mayHold(run, claimed));
      if (claimed === undefined || holder) {
        log(
          `Left #${issue} in "working": ${holder ? `run ${holder.id} may hold it` : "its claim isn't on its timeline"}.`,
        );
        continue;
      }
      await this.finish.run(stage, issue, LOST, runsUrl);
    }
  }

  private async workingIssues() {
    const { github, team, vocabulary } = this.context;
    return (await github.issues.listOpen()).flatMap((issue) => {
      const statuses = vocabulary.find(issue.labels);
      const status = statuses.length === 1 ? statuses[0] : undefined;
      if (status?.kind !== "role" || status.state !== "working") return [];
      // The vocabulary holds only the statuses of roles with a stage, so every handle here has one.
      const stage = team.stageOf(status.handle)!;
      return team.roleOf(stage).local ? [] : [{ issue: issue.number, stage, label: `${status.handle}: working` }];
    });
  }

  private async unfinishedRuns(since: string): Promise<WorkflowRun[]> {
    const { actions } = this.context.github;
    const runs = await Promise.all(CLAIMING_EVENTS.map((event) => actions.runs(ENTRY_POINTS.pipeline, event, since)));
    return runs.flat().filter((run) => run.status !== "completed");
  }
}

/** When the issue got this label, or undefined if its timeline doesn't show that it has it now. */
export function claimedAt(events: readonly TimelineEvent[], label: string): string | undefined {
  const last = events.filter((event) => event.label === label && event.kind !== "commented").at(-1);
  return last?.kind === "labeled" ? last.at : undefined;
}

/** Whether the run was created at or before the claim, so it may be the run that holds it. */
export function mayHold(run: WorkflowRun, claimedAt: string): boolean {
  return Date.parse(run.createdAt) <= Date.parse(claimedAt);
}
