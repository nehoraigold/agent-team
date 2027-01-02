import type { Role } from "../catalog/catalog.ts";
import type { TimelineEvent } from "../github/issues.ts";
import type { PullRequestSummary } from "../github/pull-requests.ts";
import { AUTOMATION, REVIEW, VERDICTS, header } from "../protocol/protocol.ts";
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

/**
 * Whether the PR's builder waits for the owner's answer: since the owner last answered, it asked a question, or the
 * engine did because the review round limit stopped it. Otherwise only reviewers wait.
 */
export function builderWaits(events: readonly TimelineEvent[], { catalog, ciRoles }: Team): boolean {
  const { bot, engine } = catalog.trust;
  const questions = ciRoles.filter((role) => role.builds).map((role) => header(role.header, "Needs human"));
  const asks = ({ actor, body = "" }: TimelineEvent) =>
    (actor === engine && body.startsWith(header(AUTOMATION, "Needs human"))) ||
    (actor === bot && questions.some((question) => body.startsWith(question)));
  const answered = events.findLastIndex((event) => event.kind === "unlabeled" && event.label === REVIEW.askingOwner);
  return events.slice(answered + 1).some((event) => event.kind === "commented" && asks(event));
}
