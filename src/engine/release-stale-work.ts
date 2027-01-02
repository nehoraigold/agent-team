import type { TimelineEvent } from "../github/issues.ts";
import { ENTRY_POINTS } from "../protocol/protocol.ts";
import type { EngineContext } from "./context.ts";
import type { UnfinishedRuns } from "./unfinished-runs.ts";

/** Every event that starts agent-pipeline.yml, whose stage jobs are the only ones that claim issues. */
const PIPELINE_EVENTS = ["issues", "pull_request", "pull_request_review", "schedule", "workflow_dispatch"];

/**
 * Sends back an issue left in "<handle>: working" by a run that ended without its Finish step, such as a runner
 * that died, and counts it as an unfinished run. An issue is stale only if no other pipeline run is still going,
 * since only pipeline runs claim issues, and its "working" label is older than this run, whose own stage jobs
 * may be working right now. Without both, it releases nothing. The platform engineer works locally, so its
 * issues are never released.
 */
export class ReleaseStaleWork {
  private readonly context: EngineContext;
  private readonly unfinished: UnfinishedRuns;

  constructor(context: EngineContext, unfinished: UnfinishedRuns) {
    this.context = context;
    this.unfinished = unfinished;
  }

  /** How many issues it released. selfRunId is this pipeline run; since is the oldest run to consider. */
  async run(selfRunId: number, since: string): Promise<number> {
    const { github, log, statuses, team } = this.context;
    const working = await this.workingIssues();
    if (working.length === 0) return 0;
    const runs = (
      await Promise.all(PIPELINE_EVENTS.map((event) => github.actions.runs(ENTRY_POINTS.pipeline, event, since)))
    ).flat();
    const self = runs.find((run) => run.id === selfRunId);
    const going = runs.find((run) => run.status !== "completed" && run.id !== selfRunId);
    if (!self || going) {
      log(
        `Left "working" issues alone: ${going ? `pipeline run ${going.id} is still going` : "this run isn't a pipeline run"}.`,
      );
      return 0;
    }
    let released = 0;
    for (const { issue, stage } of working) {
      const handle = team.roleOf(stage).handle;
      const since = labeledAt(await github.timeline.events(issue), `${handle}: working`);
      if (since === undefined || since >= Date.parse(self.createdAt)) continue;
      await statuses.set(issue, `${handle}: to do`);
      await this.unfinished.record(stage, issue, "its run ended without finishing or giving it back");
      released++;
    }
    return released;
  }

  private async workingIssues() {
    const { github, team, vocabulary } = this.context;
    return (await github.issues.listOpen()).flatMap((issue) => {
      const statuses = vocabulary.find(issue.labels);
      const status = statuses.length === 1 ? statuses[0] : undefined;
      if (status?.kind !== "role" || status.state !== "working") return [];
      // The vocabulary holds only the statuses of roles with a stage, so every handle here has one.
      const stage = team.stageOf(status.handle)!;
      return team.roleOf(stage).local ? [] : [{ issue: issue.number, stage }];
    });
  }
}

/** When the label was last added, in milliseconds, or undefined if the timeline never shows it added. */
function labeledAt(events: readonly TimelineEvent[], label: string): number | undefined {
  const added = events.filter((event) => event.kind === "labeled" && event.label === label).at(-1);
  return added && Date.parse(added.at);
}
