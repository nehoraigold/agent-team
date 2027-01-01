import type { Role } from "../catalog/catalog.ts";
import type { TimelineEvent } from "../github/issues.ts";
import type { PullRequestSummary } from "../github/pull-requests.ts";
import { REVIEW, VERDICTS } from "../protocol/protocol.ts";
import type { Team } from "../team/team.ts";
import { matchesAny } from "./paths.ts";

/** The reviewers a PR needs: every "always" reviewer, and the design-paths ones if it changes design.paths. */
export function reviewersFor(
  team: Team,
  pr: PullRequestSummary,
  files: readonly string[],
  skipped: boolean,
): readonly Role[] {
  if (pr.draft || skipped) return [];
  const touchesDesign = matchesAny(files, team.config.design?.paths ?? []);
  return team.reviewers.filter((role) => role.reviews === "always" || touchesDesign);
}

/** Whether "review: skip" is on the PR because the owner put it there. Any agent can add the label. */
export function skippedByOwner(events: readonly TimelineEvent[], owner: string): boolean {
  const last = events.filter((event) => event.label === REVIEW.skip).at(-1);
  return last?.kind === "labeled" && last.actor === owner;
}

export type Verdict = (typeof VERDICTS)[number];

/** The reviewer's verdict from its structured output (claude --json-schema), or undefined if it gave none. */
export function parseVerdict(structuredOutput: string | undefined): Verdict | undefined {
  try {
    const verdict = JSON.parse(structuredOutput ?? "").verdict;
    return VERDICTS.find((known) => known === verdict);
  } catch {
    return undefined;
  }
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
