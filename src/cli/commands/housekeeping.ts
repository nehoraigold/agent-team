import { AskAfterClosedPr } from "../../engine/ask-after-closed-pr.ts";
import { AskAfterFailedFix } from "../../engine/ask-after-failed-fix.ts";
import { ClearConflictQuestions } from "../../engine/clear-conflict-questions.ts";
import type { EngineContext } from "../../engine/context.ts";
import { FindConflicts } from "../../engine/find-conflicts.ts";
import { Finish } from "../../engine/finish.ts";
import { housekeepingScope } from "../../engine/pipeline-plan.ts";
import { ReleaseStuck } from "../../engine/release-stuck.ts";
import { RetryFailedRuns } from "../../engine/retry-failed-runs.ts";
import { SortByDependencies } from "../../engine/sort-by-dependencies.ts";
import { StatusSweep } from "../../engine/status-sweep.ts";
import { unblockedBy } from "../../engine/unblocked-by.ts";
import { ENTRY_POINTS } from "../../protocol/protocol.ts";
import { engineContext, pipelineRunsUrl, readEvent } from "../context.ts";
import { positiveInt } from "../environment.ts";
import { defaultBranch, type Io } from "../io.ts";
import { since } from "../since.ts";
import { syncLabels } from "../sync-labels.ts";
import { expectArgs, type Command } from "./command.ts";

/**
 * engine housekeeping: in a sweep, syncs labels, fixes statuses, asks about issues whose PR closed without merging,
 * sorts waiting issues by their dependencies, releases issues a lost run left in "working", retries failed PR runs and
 * asks about PRs whose conflict fix gave up, until the conflict is gone.
 * For a new issue it fixes only that issue's status.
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
  if (scope.kind === "all") {
    changed += await new SortByDependencies(context).run();
    await new AskAfterClosedPr(context).run();
    const from = since(io, context.team.catalog.limits.retryLookbackDays);
    // Finish runs the pipeline itself for each release it counts, so releases aren't added to changed.
    await new ReleaseStuck(context, new Finish(context)).run(from, pipelineRunsUrl(io.env));
    // Before the retries, which skip a PR that waits for the owner.
    await new ClearConflictQuestions(context).run();
    await new RetryFailedRuns(context).run(from);
    await new AskAfterFailedFix(context).run(defaultBranch(io.env), from);
  }
  if (changed > 0) await io.github.actions.dispatch(ENTRY_POINTS.pipeline);
};

/** engine find-conflicts: starts a conflict fix for each agent PR that conflicts with the default branch. */
export const findConflicts: Command = async (args, io) => {
  expectArgs(args, [], "find-conflicts");
  const context = await engineContext(io);
  const self = io.env.GITHUB_RUN_ID ? positiveInt(io.env.GITHUB_RUN_ID, "GITHUB_RUN_ID") : 0;
  await new FindConflicts(context, io.wait).run(
    defaultBranch(io.env),
    self,
    since(io, context.team.catalog.limits.retryLookbackDays),
  );
};

/**
 * engine issue-closed: a closed issue is no longer anywhere in the pipeline, so its status label goes. If an issue
 * waited only for it, runs the pipeline, whose sweep makes that issue ready.
 */
export const issueClosed: Command = async (args, io) => {
  expectArgs(args, [], "issue-closed");
  const { payload } = await readEvent(io.env);
  const issue = positiveInt(String(payload.issue?.number ?? ""), "The issue");
  if (payload.issue.state !== "closed") return void io.out(`#${issue} is open, so its status stays.`);
  const context = await engineContext(io);
  await clearStatus(issue, context, io);
  const unblocked = await unblockedBy(issue, context);
  if (unblocked.length === 0) return;
  await io.github.actions.dispatch(ENTRY_POINTS.pipeline);
  io.out(`Nothing blocks ${unblocked.map((number) => `#${number}`).join(", ")} now: started ${ENTRY_POINTS.pipeline}.`);
};

async function clearStatus(issue: number, { vocabulary }: EngineContext, io: Io): Promise<void> {
  const labels = await io.github.issueLabels.list(issue);
  const kept = labels.filter((label) => !vocabulary.isStatusLabel(label));
  if (kept.length === labels.length) return io.out(`#${issue} has no status.`);
  await io.github.issueLabels.replace(issue, kept);
  io.out(`#${issue} is closed: removed its status.`);
}

/** engine dispatch-pipeline: runs the calling repo's pipeline now. */
export const dispatchPipeline: Command = async (args, io) => {
  expectArgs(args, [], "dispatch-pipeline");
  await io.github.actions.dispatch(ENTRY_POINTS.pipeline);
  io.out(`Started ${ENTRY_POINTS.pipeline}.`);
};
