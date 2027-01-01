import type { Requirement } from "../catalog/catalog.ts";
import type { GitHub } from "../github/github.ts";
import { dependenciesOf } from "../issues/issue-facts.ts";
import { header } from "../protocol/protocol.ts";

export class MoveConditionError extends Error {}

/**
 * Checks what a move requires (catalog/transitions.yml), before set-status makes it. A required reason is posted
 * on the issue first, so it's on record even if the label change then fails.
 */
export class MoveConditions {
  private readonly github: Pick<GitHub, "issues" | "pulls">;

  constructor(github: Pick<GitHub, "issues" | "pulls">) {
    this.github = github;
  }

  /** author is the comment header's name, such as "Architect". */
  async meet(issue: number, requires: readonly Requirement[], reason: string | undefined, author: string) {
    const why = reason?.trim();
    if (!requires.includes("reason") && why !== undefined)
      throw new MoveConditionError(`#${issue}: this move takes no --reason.`);
    if (requires.includes("reason") && !why)
      throw new MoveConditionError(`#${issue}: this move needs --reason "<why>", which set-status posts on the issue.`);
    if (requires.includes("open dependency") && !(await this.hasOpenDependency(issue)))
      throw new MoveConditionError(
        `#${issue}: this move needs a "Depends on:" line in the issue's body that names an open issue.`,
      );
    if (why) await this.github.issues.comment(issue, `${header(author, "Waiting")} ${why}`);
  }

  /** Counts as open what Claim does, so Claim holds back every issue given back here. */
  private async hasOpenDependency(issue: number): Promise<boolean> {
    const { issues, pulls } = this.github;
    const [{ body }, openIssues, openPrs] = await Promise.all([issues.get(issue), issues.listOpen(), pulls.listOpen()]);
    const open = new Set([...openIssues, ...openPrs].map((item) => item.number));
    return dependenciesOf(body).some((dependency) => open.has(dependency));
  }
}
