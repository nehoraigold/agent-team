import { FindConflicts } from "../../engine/find-conflicts.ts";
import { housekeepingScope } from "../../engine/pipeline-plan.ts";
import { ReleaseStaleWork } from "../../engine/release-stale-work.ts";
import { RetryFailedRuns } from "../../engine/retry-failed-runs.ts";
import { RouteBacklog } from "../../engine/route-backlog.ts";
import { StatusSweep } from "../../engine/status-sweep.ts";
import { UnfinishedRuns } from "../../engine/unfinished-runs.ts";
import { ENTRY_POINTS } from "../../protocol/protocol.ts";
import { engineContext, readEvent } from "../context.ts";
import { positiveInt } from "../environment.ts";
import { defaultBranch, type Io } from "../io.ts";
import { since } from "../since.ts";
import { syncLabels } from "../sync-labels.ts";
import { expectArgs, type Command } from "./command.ts";

/**
 * engine housekeeping: in a sweep, syncs labels, fixes statuses, routes the backlog, releases stale "working"
 * issues and retries failed PR runs.
 * For a new issue it fixes only that issue's status; for an issue sent to backlog it routes only that issue.
 * The engine's label changes start no workflow, so it runs the pipeline itself when it changed a status.
 */
export const housekeeping: Command = async (args, io) => {
  expectArgs(args, [], "housekeeping");
  const scope = housekeepingScope(await readEvent(io.env));
  const context = await engineContext(io);
  let changed = 0;
  if (scope.kind === "all") await syncLabels(context.team, io);
  if (scope.kind === "all" || scope.kind === "status") {
    changed += await new StatusSweep(context).run(scope.kind === "status" ? scope.issue : undefined);
  }
  if (scope.kind === "all" || scope.kind === "backlog") {
    changed += await new RouteBacklog(context).run(scope.kind === "backlog" ? scope.issue : undefined);
  }
  if (scope.kind === "all") {
    const from = since(io, context.team.catalog.limits.retryLookbackDays);
    // Each release counts as an unfinished run, which runs the pipeline itself, so it isn't added to changed.
    await new ReleaseStaleWork(context, new UnfinishedRuns(context)).run(selfRunId(io), from);
    await new RetryFailedRuns(context).run(from);
  }
  if (changed > 0) await io.github.actions.dispatch(ENTRY_POINTS.pipeline);
};

/** engine find-conflicts: starts a conflict fix for each agent PR that conflicts with the default branch. */
export const findConflicts: Command = async (args, io) => {
  expectArgs(args, [], "find-conflicts");
  const context = await engineContext(io);
  const self = selfRunId(io);
  await new FindConflicts(context, io.wait).run(
    defaultBranch(io.env),
    self,
    since(io, context.team.catalog.limits.retryLookbackDays),
  );
};

/** engine clear-status: a closed issue is no longer anywhere in the pipeline, so its status label goes. */
export const clearStatus: Command = async (args, io) => {
  expectArgs(args, [], "clear-status");
  const { payload } = await readEvent(io.env);
  const issue = positiveInt(String(payload.issue?.number ?? ""), "The issue");
  if (payload.issue.state !== "closed") return void io.out(`#${issue} is open, so its status stays.`);
  const context = await engineContext(io);
  const labels = await io.github.issueLabels.list(issue);
  const kept = labels.filter((label) => !context.vocabulary.isStatusLabel(label));
  if (kept.length === labels.length) return void io.out(`#${issue} has no status.`);
  await io.github.issueLabels.replace(issue, kept);
  io.out(`#${issue} is closed: removed its status.`);
};

/** engine dispatch-pipeline: runs the calling repo's pipeline now. */
export const dispatchPipeline: Command = async (args, io) => {
  expectArgs(args, [], "dispatch-pipeline");
  await io.github.actions.dispatch(ENTRY_POINTS.pipeline);
  io.out(`Started ${ENTRY_POINTS.pipeline}.`);
};

/** This workflow run's id, so a command can tell its own run from others; 0 outside Actions. */
function selfRunId(io: Io): number {
  return io.env.GITHUB_RUN_ID ? positiveInt(io.env.GITHUB_RUN_ID, "GITHUB_RUN_ID") : 0;
}
