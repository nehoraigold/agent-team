import { REVIEW } from "../protocol/protocol.ts";
import type { EngineContext } from "./context.ts";
import { asksOnlyAboutConflict, sinceAnswered } from "./pr-questions.ts";

/**
 * Takes back the question about a conflict once the conflict is gone, such as after the default branch changed and a
 * new fix worked. Left on, "review: asking owner" would stop the sweep from retrying the PR's failed runs.
 */
export class ClearConflictQuestions {
  private readonly context: EngineContext;

  constructor(context: EngineContext) {
    this.context = context;
  }

  /** Keeps the label if anyone also asked something else. */
  async run(): Promise<void> {
    const { github, log, team } = this.context;
    const { trust } = team.catalog;
    for (const { number, author, mergeable, labels } of await github.pulls.listOpen()) {
      if (author !== trust.bot || mergeable !== "MERGEABLE" || !labels.includes(REVIEW.askingOwner)) continue;
      if (!asksOnlyAboutConflict(sinceAnswered(await github.timeline.events(number)), trust)) continue;
      await github.issues.removeLabel(number, REVIEW.askingOwner);
      log(`PR #${number} no longer conflicts, so cleared the question about it.`);
    }
  }
}
