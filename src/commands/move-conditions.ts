import type { Requirement } from "../catalog/catalog.ts";
import type { Issues } from "../github/issues.ts";
import { dependenciesOf } from "../issues/issue-facts.ts";
import { header } from "../protocol/protocol.ts";

export class MoveConditionError extends Error {}

/**
 * Checks what a move requires (catalog/transitions.yml), before set-status makes it. A required reason is posted
 * on the issue first, so it's on record even if the label change then fails.
 */
export class MoveConditions {
  private readonly issues: Pick<Issues, "get" | "comment">;

  constructor(issues: Pick<Issues, "get" | "comment">) {
    this.issues = issues;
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
    if (why) await this.issues.comment(issue, `${header(author, "Waiting")} ${why}`);
  }

  private async hasOpenDependency(issue: number): Promise<boolean> {
    const dependencies = dependenciesOf((await this.issues.get(issue)).body);
    const found = await Promise.all(dependencies.map((dependency) => this.issues.get(dependency)));
    return found.some((dependency) => dependency.open);
  }
}
