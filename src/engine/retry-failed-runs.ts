import { ENTRY_POINTS } from "../protocol/protocol.ts";
import type { EngineContext } from "./context.ts";
import { judgeFailedRuns, type RunKind } from "./failed-runs.ts";

/** The PR work that nothing else retries, and the events that start it (CONTRACT.md §5.1). */
const SOURCES: readonly { workflow: string; events: readonly string[]; kind: RunKind }[] = [
  { workflow: ENTRY_POINTS.review, events: ["pull_request"], kind: "review" },
  { workflow: ENTRY_POINTS.pipeline, events: ["pull_request", "pull_request_review"], kind: "feedback" },
  { workflow: ENTRY_POINTS.fixConflicts, events: ["workflow_dispatch"], kind: "conflict" },
];

/**
 * Re-runs failed reviews, feedback runs and conflict fixes, usually stopped by the usage limit.
 * Issue stages need no retry: a failed run sends its issue back to "to do", and the next sweep claims it.
 */
export class RetryFailedRuns {
  private readonly context: EngineContext;

  constructor(context: EngineContext) {
    this.context = context;
  }

  async run(since: string): Promise<number> {
    const { github, log, team } = this.context;
    const prs = await github.pulls.listOpen();
    let retried = 0;
    for (const source of SOURCES) {
      const runs = (
        await Promise.all(source.events.map((event) => github.actions.runs(source.workflow, event, since)))
      ).flat();
      for (const judged of judgeFailedRuns(runs, prs, source.kind, team.catalog.limits.retries)) {
        const which = `${source.workflow} run ${judged.run.id} (PR ${judged.pr ?? "-"})`;
        if (judged.verdict !== "retry") log(`Skipped ${which}: ${judged.verdict}.`);
        else {
          await github.actions.rerunFailed(judged.run.id);
          log(`Re-ran the failed jobs of ${which}.`);
          retried++;
        }
      }
    }
    return retried;
  }
}
