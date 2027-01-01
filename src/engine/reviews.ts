import type { Role } from "../catalog/catalog.ts";
import type { TimelineEvent } from "../github/issues.ts";
import type { PullRequestSummary } from "../github/pull-requests.ts";
import { REVIEW } from "../protocol/protocol.ts";
import type { Team } from "../team/team.ts";
import { matchesAny } from "./paths.ts";

/** The reviewers a PR needs: every "always" reviewer, and the design-paths ones if it changes design.paths. */
export function reviewersFor(team: Team, pr: PullRequestSummary, files: readonly string[]): readonly Role[] {
  if (pr.draft || pr.labels.includes(REVIEW.skip)) return [];
  const touchesDesign = matchesAny(files, team.config.design?.paths ?? []);
  return team.reviewers.filter((role) => role.reviews === "always" || touchesDesign);
}

/** What a reviewer decided, from the PR's labels, or undefined if it decided nothing. */
export function verdictOf(labels: readonly string[], role: Role): "approved" | "changes requested" | undefined {
  if (labels.includes(REVIEW.approved(role.handle))) return "approved";
  return labels.includes(REVIEW.changesRequested) ? "changes requested" : undefined;
}

/** Why a PR isn't ready to merge on the reviewers' side, or undefined if it is. */
export function missingReviews(labels: readonly string[], reviewers: readonly Role[]): string | undefined {
  if (labels.includes(REVIEW.changesRequested))
    return "A reviewer requested changes. The next push starts new reviews.";
  const missing = reviewers.map((role) => REVIEW.approved(role.handle)).filter((label) => !labels.includes(label));
  return missing.length > 0 ? `These approvals are missing: ${missing.join(", ")}.` : undefined;
}

/**
 * Review rounds since the owner last stepped in. A round is one "review: changes requested" that a reviewer
 * added. The engine adding it (for the owner's GitHub review) or the owner clearing "review: asking owner" resets it.
 */
export function reviewRounds(events: readonly TimelineEvent[], engine: string): number {
  let rounds = 0;
  for (const event of events) {
    if (event.kind === "unlabeled" && event.label === REVIEW.askingOwner) rounds = 0;
    else if (event.kind === "labeled" && event.label === REVIEW.changesRequested)
      rounds = event.actor === engine ? 0 : rounds + 1;
  }
  return rounds;
}
