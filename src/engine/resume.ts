import type { Stage } from "../catalog/catalog.ts";
import { ENTRY_POINTS, REVIEW, gateLabel, isHeaderComment } from "../protocol/protocol.ts";
import type { EngineContext, StatusWriter } from "./context.ts";
import { classifyReply } from "./reply.ts";
import type { ReviewRerun } from "./rerun-reviews.ts";
import { builderWaits } from "./reviews.ts";

/** A new comment, as resume.yml's event gives it. */
export interface NewComment {
  readonly issue: number;
  readonly isPullRequest: boolean;
  readonly labels: readonly string[];
  readonly body: string;
  readonly authorLogin: string;
  readonly authorId: number;
}

/**
 * Turns the owner's answer to a waiting question into the next status, so the reply alone resumes the work.
 * On a gated stage, the reply may sign it off (CONTRACT.md §8). A delegate may answer on issues only.
 * On a PR, it starts whoever waited: the builder, or else the reviewers.
 */
export class Resume {
  private readonly context: EngineContext;
  private readonly statuses: StatusWriter;
  private readonly reviews: ReviewRerun;

  /** statuses writes as resume, whose transitions only an answer may make. reviews re-runs a PR's reviewers. */
  constructor(context: EngineContext, statuses: StatusWriter, reviews: ReviewRerun) {
    this.context = context;
    this.statuses = statuses;
    this.reviews = reviews;
  }

  /** Whether the pipeline should run now. */
  async run(comment: NewComment): Promise<boolean> {
    const { log } = this.context;
    if (isHeaderComment(comment.body)) return this.ignore("A comment with a **[Role] header is never an answer.");
    if (comment.isPullRequest) return this.resumeReview(comment);
    if (!this.isOwner(comment) && !this.isDelegate(comment))
      return this.ignore(`${comment.authorLogin} isn't the owner.`);
    const handle = this.askingHandle(comment.labels);
    if (handle === undefined) return this.ignore(`#${comment.issue} has no question waiting.`);
    const stage = this.context.team.stageOf(handle);
    if (stage && this.context.team.gateMode(stage) !== "off") await this.answerGate(comment, stage, handle);
    else await this.statuses.set(comment.issue, `${handle}: to do`);
    log(`The owner answered #${comment.issue}.`);
    return true;
  }

  private async resumeReview(comment: NewComment): Promise<boolean> {
    if (!this.isOwner(comment)) return this.ignore("On a PR, only the owner's reply counts.");
    const { github, log, team } = this.context;
    const pr = comment.issue;
    // Merging or closing a PR leaves the question's label on, and GitHub's "Close with comment" posts a comment too.
    if (!(await github.pulls.listOpen()).some((open) => open.number === pr))
      return this.ignore(`PR #${pr} isn't open, so nobody waits for an answer.`);
    log(`The owner answered on PR #${pr}.`);
    if (builderWaits(await github.timeline.events(pr), team)) {
      // Dispatch first: without the label, a second try would find no question, and the answer would be lost.
      await github.actions.dispatch(ENTRY_POINTS.fixConflicts, { pr: String(pr) });
      log(`PR #${pr}: sent the answer to its builder (${ENTRY_POINTS.fixConflicts}).`);
      await github.issues.removeLabel(pr, REVIEW.askingOwner);
    } else {
      await github.issues.removeLabel(pr, REVIEW.askingOwner);
      await this.reviews.rerun(pr);
    }
    return false;
  }

  private async answerGate(comment: NewComment, stage: Stage, handle: string): Promise<void> {
    const { issues } = this.context.github;
    await issues.removeLabel(comment.issue, gateLabel(stage.id, "signed off with changes"));
    const kind = classifyReply(comment.body);
    if (kind === "approved") {
      await issues.removeLabel(comment.issue, gateLabel(stage.id, "signed off"));
      await issues.addLabel(comment.issue, gateLabel(stage.id, "signed off"));
      // The catalog gives every gated stage a next stage (test/catalog.test.ts).
      const next = this.context.team.nextHandles(handle)[0]!;
      await this.statuses.set(comment.issue, `${next}: to do`);
      return;
    }
    if (kind === "approved with changes")
      await issues.addLabel(comment.issue, gateLabel(stage.id, "signed off with changes"));
    await this.statuses.set(comment.issue, `${handle}: to do`);
  }

  private askingHandle(labels: readonly string[]): string | undefined {
    const asking = this.context.vocabulary
      .find(labels)
      .find((status) => status.kind === "role" && status.state === "asking owner");
    return asking?.kind === "role" ? asking.handle : undefined;
  }

  private isOwner(comment: NewComment): boolean {
    return comment.authorLogin === this.context.owner;
  }

  private isDelegate(comment: NewComment): boolean {
    return this.context.team.catalog.trust.delegates.some((delegate) => delegate.id === comment.authorId);
  }

  private ignore(reason: string): false {
    this.context.log(reason);
    return false;
  }
}
