import type { IssueSummary } from "../github/issues.ts";
import { isPrFor } from "../issues/issue-facts.ts";
import { AUTOMATION, header } from "../protocol/protocol.ts";
import { formatStatus } from "../status/status.ts";
import type { EngineContext } from "./context.ts";

/**
 * Asks the owner what to do with an issue left "in review" after its PR closed without merging. Nothing else
 * moves such an issue on. The PM routes the answer (roles/product-manager.md).
 */
export class AskAfterClosedPr {
  private readonly context: EngineContext;

  constructor(context: EngineContext) {
    this.context = context;
  }

  /** How many issues it asked about. */
  async run(): Promise<number> {
    const { github, log } = this.context;
    // Issues first: an issue goes to "in review" only once its PR is open, so that PR is in the later list.
    const inReview = (await github.issues.listOpen()).filter((issue) => this.isInReview(issue));
    const prs = await github.pulls.listOpen();
    let asked = 0;
    for (const { number } of inReview.filter((issue) => !prs.some((pr) => isPrFor(pr, issue.number)))) {
      const last = (await github.pulls.closing(number)).at(-1);
      if (last && last.state !== "CLOSED") {
        log(`Left #${number} in review: PR #${last.number} is ${last.state.toLowerCase()}.`);
        continue;
      }
      await this.ask(number, last?.number);
      asked++;
    }
    return asked;
  }

  private isInReview(issue: IssueSummary): boolean {
    const statuses = this.context.vocabulary.find(issue.labels).map(formatStatus);
    return statuses.length === 1 && statuses[0] === "in review";
  }

  private async ask(issue: number, pr: number | undefined): Promise<void> {
    const { github, statuses } = this.context;
    const what = pr ? `PR #${pr} closed without merging.` : "This issue is in review, but no PR for it is open.";
    await statuses.set(issue, "pm: asking owner");
    await github.issues.comment(
      issue,
      `${header(AUTOMATION, "Needs human")} ${what} What next?\n\n` +
        "- **A:** build it again\n- **B:** redo the plan\n- **C:** change the scope\n- **D:** drop it\n\n" +
        "Reply with a letter and anything the team should do differently. The PM takes it from there.",
    );
  }
}
