import { AUTOMATION, REVIEW, header } from "../protocol/protocol.ts";
import type { EngineContext } from "./context.ts";
import { reviewRounds } from "./reviews.ts";

/**
 * Decides whether review feedback may send a PR back to its builder. After the limit of rounds the owner decides.
 * The owner's own "request changes" review always may: the engine records it as the label, which resets the count.
 */
export class ReviewRounds {
  private readonly context: EngineContext;

  constructor(context: EngineContext) {
    this.context = context;
  }

  async allowed(pr: number, ownerReview: boolean): Promise<boolean> {
    const { github, team, log } = this.context;
    if (ownerReview) {
      await github.issues.removeLabel(pr, REVIEW.askingOwner);
      await github.issues.removeLabel(pr, REVIEW.changesRequested);
      await github.issues.addLabel(pr, REVIEW.changesRequested);
      log(`The owner requested changes on PR #${pr}, so the limit doesn't apply.`);
      return true;
    }
    const limit = team.catalog.limits.reviewRounds;
    const rounds = reviewRounds(await github.timeline.events(pr), team.catalog.trust.engine);
    log(`PR #${pr} is on review round ${rounds} of ${limit}.`);
    if (rounds < limit) return true;
    await github.issues.addLabel(pr, REVIEW.askingOwner);
    await github.issues.comment(
      pr,
      `${header(AUTOMATION, "Needs human")} The review round limit is reached (${rounds} of ${limit}). The builder won't be sent back again ` +
        `automatically. Owner: merge as is, rule on what's still open in the latest reviews, or submit a "Request ` +
        `changes" review to send it back with more rounds.`,
    );
    return false;
  }
}
