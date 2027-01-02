import { reviewersFor, skippedByOwner } from "../engine/reviews.ts";
import type { Timeline } from "../github/issues.ts";
import type { PullRequestSummary, PullRequests } from "../github/pull-requests.ts";
import { REVIEW } from "../protocol/protocol.ts";
import type { Team } from "../team/team.ts";
import type { CiRuns } from "./ci-runs.ts";
import type { InboxItem, InboxSource } from "./inbox.ts";
import { questionItem } from "./question-item.ts";
import type { Questions } from "./questions.ts";

/** Everything PullRequestItems reads. */
export interface PullRequestReads {
  readonly pulls: Pick<PullRequests, "listOpen" | "files">;
  readonly timeline: Pick<Timeline, "events">;
  readonly questions: Questions;
  readonly ciRuns: CiRuns;
}

/**
 * The PRs that wait for the owner's answer or approval. Agents can add approval labels, so "ready" only
 * suggests what to look at: the required check still decides what can merge.
 */
export class PullRequestItems implements InboxSource {
  private readonly reads: PullRequestReads;
  private readonly team: Team;
  private readonly owner: string;

  constructor(reads: PullRequestReads, team: Team, owner: string) {
    this.reads = reads;
    this.team = team;
    this.owner = owner;
  }

  async items(): Promise<readonly InboxItem[]> {
    const prs = await this.reads.pulls.listOpen();
    return (await Promise.all(prs.map((pr) => this.itemsOf(pr)))).flat();
  }

  private async itemsOf(pr: PullRequestSummary): Promise<readonly InboxItem[]> {
    if (pr.labels.includes(REVIEW.askingOwner))
      return [questionItem("PR question", pr, await this.reads.questions.lastOn(pr.number))];
    return (await this.isReady(pr)) ? [this.readyItem(pr)] : [];
  }

  private async isReady(pr: PullRequestSummary): Promise<boolean> {
    if (pr.draft || !(await this.passedReview(pr))) return false;
    return (await this.reads.ciRuns.onPr(pr))?.conclusion === "success";
  }

  private async passedReview(pr: PullRequestSummary): Promise<boolean> {
    const skipped = skippedByOwner(await this.reads.timeline.events(pr.number), this.owner);
    if (!skipped && pr.labels.includes(REVIEW.changesRequested)) return false;
    const reviewers = reviewersFor(this.team, pr, await this.reads.pulls.files(pr.number), skipped);
    return reviewers.every((role) => pr.labels.includes(REVIEW.approved(role.handle)));
  }

  private readyItem(pr: PullRequestSummary): InboxItem {
    return { section: "ready PR", todo: this.todoFor(pr), title: pr.title, url: pr.url };
  }

  private todoFor({ number, author, mergeable }: PullRequestSummary): string {
    // GitHub doesn't let anyone approve their own PR.
    const verb = author === this.owner ? "merge" : "approve";
    if (mergeable !== "CONFLICTING") return `${verb[0]!.toUpperCase()}${verb.slice(1)} #${number}`;
    // The automation tries to fix an agent's PR, but it can give up, so the owner still sees the PR.
    if (author === this.team.catalog.trust.bot) return `Approve #${number} once its builder has fixed the conflicts`;
    return `Resolve the conflicts in #${number}, then ${verb} it`;
  }
}
