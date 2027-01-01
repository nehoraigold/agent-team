import type { IssueSummary } from "../github/issues.ts";
import { DIGEST_TITLE } from "../protocol/protocol.ts";
import { formatStatus } from "../status/status.ts";
import type { EngineContext } from "./context.ts";
import { Intake } from "./intake.ts";

/**
 * Keeps "exactly one status per open issue" (CONTRACT.md §5.8). An issue with none gets "in review" if a PR
 * closes it, or else "pm: to do" if the intake allows its author. Two or more are reported, never guessed at.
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
    const inPr = new Set(prs.flatMap((pr) => pr.closes));
    let fixed = 0;
    for (const issue of issues.filter((candidate) => onlyIssue === undefined || candidate.number === onlyIssue)) {
      if (await this.check(issue, inPr)) fixed++;
    }
    return fixed;
  }

  private async check(issue: IssueSummary, inPr: ReadonlySet<number>): Promise<boolean> {
    const { log, statuses, vocabulary, team, owner } = this.context;
    if (issue.title === DIGEST_TITLE) return false;
    const found = vocabulary.find(issue.labels);
    if (found.length > 1) {
      log(
        `::warning::#${issue.number} has ${found.length} statuses (${found.map(formatStatus).join(", ")}). Leave it one.`,
      );
      return false;
    }
    if (found.length === 1) return false;
    if (inPr.has(issue.number)) await statuses.set(issue.number, "in review");
    else if (new Intake(team, owner).allows(issue.author)) await statuses.set(issue.number, "pm: to do");
    else {
      log(
        `#${issue.number} has no status and is from ${issue.author}; this repo's intake takes only the owner's issues.`,
      );
      return false;
    }
    return true;
  }
}
