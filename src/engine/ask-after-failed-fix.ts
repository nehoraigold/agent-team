import type { WorkflowRun } from "../github/actions.ts";
import type { PullRequestSummary } from "../github/pull-requests.ts";
import { AUTOMATION, ENTRY_POINTS, REVIEW, fixConflictsTitle, header } from "../protocol/protocol.ts";
import type { EngineContext } from "./context.ts";
import { judgeFailedRuns } from "./failed-runs.ts";

const QUESTION = `${header(AUTOMATION, "Needs human")} This PR still conflicts`;

/**
 * Asks the owner about an agent's PR whose conflict fix gave up. FindConflicts starts one fix per version of the
 * default branch, so nothing else works on the PR until that branch changes.
 */
export class AskAfterFailedFix {
  private readonly context: EngineContext;

  constructor(context: EngineContext) {
    this.context = context;
  }

  /** since: how far back to look for fixes. Returns how many PRs it asked about. */
  async run(defaultBranch: string, since: string): Promise<number> {
    const { github, team } = this.context;
    const conflicting = (await github.pulls.listOpen()).filter(
      ({ author, mergeable, labels }) =>
        author === team.catalog.trust.bot && mergeable === "CONFLICTING" && !labels.includes(REVIEW.askingOwner),
    );
    if (conflicting.length === 0) return 0;
    const [branchChangedAt, fixes] = await Promise.all([
      github.actions.lastCommitAt(defaultBranch),
      github.actions.runs(ENTRY_POINTS.fixConflicts, "workflow_dispatch", since),
    ]);
    let asked = 0;
    for (const pr of conflicting) {
      const fix = gaveUp(fixes, pr, branchChangedAt, team.catalog.limits.retries);
      if (!fix || (await this.hasAsked(pr.number, branchChangedAt))) continue;
      await this.ask(pr.number, defaultBranch, fix);
      asked++;
    }
    return asked;
  }

  private async hasAsked(pr: number, since: string): Promise<boolean> {
    const { github, team } = this.context;
    return (await github.timeline.events(pr)).some(
      ({ actor, at, body = "" }) => actor === team.catalog.trust.engine && at > since && body.startsWith(QUESTION),
    );
  }

  private async ask(pr: number, defaultBranch: string, fix: WorkflowRun): Promise<void> {
    const { github, log } = this.context;
    // The label first: a comment alone would count as asked, and the owner's reply to it would start nothing.
    await github.issues.addLabel(pr, REVIEW.askingOwner);
    await github.issues.comment(
      pr,
      `${QUESTION} with \`${defaultBranch}\`, and the automation stopped trying to fix it ([last run](${fix.url})). ` +
        "What next?\n\n" +
        "- **Let the builder try again:** comment here, with how to resolve the conflict if you know.\n" +
        `- **Resolve it yourself:** push the fix to this PR's branch, then remove the label \`${REVIEW.askingOwner}\`.\n` +
        "- **Drop it:** close this PR. The automation then asks what to do with its issue.",
    );
    log(`PR #${pr}: its conflict fix gave up, so asked the owner.`);
  }
}

/** The PR's last fix, if it ran against this version of the branch and nothing will run it again. */
function gaveUp(
  fixes: readonly WorkflowRun[],
  pr: PullRequestSummary,
  branchChangedAt: string,
  retries: number,
): WorkflowRun | undefined {
  const mine = fixes.filter((run) => run.title === fixConflictsTitle(pr.number) && run.conclusion !== "skipped");
  const last = mine.reduce<WorkflowRun | undefined>((a, b) => (a && a.id > b.id ? a : b), undefined);
  if (!last || last.createdAt <= branchChangedAt || mine.some((run) => run.status !== "completed")) return undefined;
  const willRetry = judgeFailedRuns([last], [pr], "conflict", retries).some(({ verdict }) => verdict === "retry");
  return willRetry ? undefined : last;
}
