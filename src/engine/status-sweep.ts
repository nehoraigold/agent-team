import type { IssueSummary } from "../github/issues.ts";
import type { PullRequestSummary } from "../github/pull-requests.ts";
import { formatStatus, type Status } from "../status/status.ts";
import type { EngineContext } from "./context.ts";
import { earlyPr } from "./early-pr.ts";
import { Intake } from "./intake.ts";

/**
 * Keeps "exactly one status per open issue" (CONTRACT.md §5.8). An issue with none gets "in review" if a PR
 * closes it, or else "pm: to do" if the intake allows its author. Two or more are reported, never guessed at.
 * An issue that waits to be planned while a PR for it is open goes to "in review" too.
 */
export class StatusSweep {
  private readonly context: EngineContext;

  constructor(context: EngineContext) {
    this.context = context;
  }

  /** How many issues it gave a status. onlyIssue limits the sweep to one issue. */
  async run(onlyIssue?: number): Promise<number> {
    const { github } = this.context;
    const [issues, prs] = await Promise.all([github.issues.listOpen(), github.pulls.listOpen()]);
    let fixed = 0;
    for (const issue of issues.filter((candidate) => onlyIssue === undefined || candidate.number === onlyIssue)) {
      if (await this.check(issue, prs)) fixed++;
    }
    return fixed;
  }

  private async check(issue: IssueSummary, prs: readonly PullRequestSummary[]): Promise<boolean> {
    const { log, statuses, vocabulary, team, owner } = this.context;
    const found = vocabulary.find(issue.labels);
    if (found.length > 1) {
      log(
        `::warning::#${issue.number} has ${found.length} statuses (${found.map(formatStatus).join(", ")}). Leave it one.`,
      );
      return false;
    }
    if (found.length === 1 && !this.waitsDespitePr(issue.number, found[0]!, prs)) return false;
    if (found.length === 1 || prs.some((pr) => pr.closes.includes(issue.number)))
      await statuses.set(issue.number, "in review");
    else if (new Intake(team, owner).allows(issue.author)) await statuses.set(issue.number, "pm: to do");
    else {
      log(
        `#${issue.number} has no status and is from ${issue.author}; this repo's intake takes only the owner's issues.`,
      );
      return false;
    }
    return true;
  }

  private waitsDespitePr(issue: number, status: Status, prs: readonly PullRequestSummary[]): boolean {
    if (status.kind !== "role" || (status.state !== "to do" && status.state !== "backlog")) return false;
    return earlyPr(this.context, issue, this.context.team.stageOf(status.handle)!, prs) !== undefined;
  }
}
