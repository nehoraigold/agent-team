import type { Role } from "../catalog/catalog.ts";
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
      `${header(AUTOMATION, "Needs human")} This PR reached the review round limit (${rounds} of ${limit}), and its reviewers still ` +
        "want changes. Nothing more runs on it until you choose:\n\n" +
        "- **Rule on it:** comment here with what to do about the open items, such as `drop 1, fix 2`. Any comment of " +
        "yours counts. The builder applies it, the reviewers check again, and the count restarts.\n" +
        '- **Send everything back:** submit a "Request changes" review. The builder fixes every open item and ' +
        "whatever you add, and the count restarts.\n" +
        `- **Merge it as it is:** add the label \`${REVIEW.skip}\`, re-run all jobs of the PR's "Agent review" run, then merge.` +
        team.reviewers
          .filter((role) => role.unskippable)
          .map(stillReviews)
          .join(""),
    );
    return false;
  }
}

const stillReviews = ({ title }: Role): string =>
  ` On an agent's PR, the ${title} still has to approve. To overrule that review, rule on it instead.`;
