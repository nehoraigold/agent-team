import type { WorkflowRun } from "../github/actions.ts";
import type { Mergeable } from "../github/pull-requests.ts";
import { ENTRY_POINTS, fixConflictsTitle } from "../protocol/protocol.ts";
import type { EngineContext } from "./context.ts";

const ATTEMPTS = 6;
const PAUSE_MS = 10_000;

/**
 * Starts a conflict fix for each agent PR that conflicts with the default branch. GitHub runs no pull_request
 * workflow on a conflicting PR, so a PR can't report its own conflict. At most one fix per version of the branch.
 */
export class FindConflicts {
  private readonly context: EngineContext;
  private readonly wait: (ms: number) => Promise<void>;

  constructor(context: EngineContext, wait: (ms: number) => Promise<void>) {
    this.context = context;
    this.wait = wait;
  }

  async run(defaultBranch: string, selfRunId: number, since: string): Promise<number> {
    const { github, log, team } = this.context;
    const [prs, branchChangedAt, fixes] = await Promise.all([
      github.pulls.listOpen(),
      github.actions.lastCommitAt(defaultBranch),
      github.actions.runs(ENTRY_POINTS.fixConflicts, "workflow_dispatch", since),
    ]);
    let started = 0;
    for (const pr of prs.filter((candidate) => candidate.author === team.catalog.trust.bot)) {
      const state = await this.mergeable(pr.number, pr.mergeable);
      const skip = state === "CONFLICTING" ? reasonToSkip(fixes, pr.number, branchChangedAt, selfRunId) : state;
      if (skip) log(`PR #${pr.number}: ${skip}.`);
      else {
        log(`PR #${pr.number} conflicts with ${defaultBranch}; starting a fix.`);
        await github.actions.dispatch(ENTRY_POINTS.fixConflicts, { pr: String(pr.number) });
        started++;
      }
    }
    return started;
  }

  /** GitHub computes mergeability lazily, so UNKNOWN is asked again a few times. */
  private async mergeable(pr: number, first: Mergeable): Promise<Mergeable> {
    let state = first;
    for (let attempt = 1; state === "UNKNOWN" && attempt < ATTEMPTS; attempt++) {
      await this.wait(PAUSE_MS);
      state = (await this.context.github.pulls.get(pr)).mergeable;
    }
    return state;
  }
}

/** Why a conflicting PR needs no new fix, or undefined if it does. */
export function reasonToSkip(
  fixes: readonly WorkflowRun[],
  pr: number,
  branchChangedAt: string,
  self: number,
): string | undefined {
  const mine = fixes.filter((run) => run.title === fixConflictsTitle(pr));
  if (mine.some((run) => run.status !== "completed" && run.id !== self))
    return "conflicts, but a fix is already running";
  if (mine.some((run) => run.createdAt > branchChangedAt))
    return "conflicts, but a fix already ran against this version";
  return undefined;
}
