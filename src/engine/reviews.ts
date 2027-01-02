import type { Role, Trust } from "../catalog/catalog.ts";
import type { GitHub } from "../github/github.ts";
import type { TimelineEvent } from "../github/issues.ts";
import type { PullRequestSummary } from "../github/pull-requests.ts";
import { AUTOMATION, REVIEW, VERDICTS, header, isQuestion } from "../protocol/protocol.ts";
import type { Team } from "../team/team.ts";
import { matchesAny } from "./paths.ts";

/**
 * The reviewers a PR needs: every "always" reviewer, and the design-paths ones if it changes design.paths.
 * skipped: the owner added "review: skip", so only an agent's PR is reviewed, by the roles nothing skips.
 */
export function reviewersFor(
  team: Team,
  pr: PullRequestSummary,
  files: readonly string[],
  skipped: boolean,
): readonly Role[] {
  if (pr.draft) return [];
  const touchesDesign = matchesAny(files, team.config.design?.paths ?? []);
  const byAgent = pr.author === team.catalog.trust.bot;
  return team.reviewers
    .filter((role) => role.reviews === "always" || touchesDesign)
    .filter((role) => !skipped || (byAgent && role.unskippable));
}

/**
 * Reads the PR and finds its reviewers. The plan that starts them and the required check both call this. The PR can
 * change in between, so the check also fails if it finds a reviewer that the plan didn't start.
 */
export async function reviewersOf(
  { pulls, timeline }: Pick<GitHub, "pulls" | "timeline">,
  team: Team,
  number: number,
  owner: string,
): Promise<readonly Role[]> {
  const [pr, files, events] = await Promise.all([pulls.get(number), pulls.files(number), timeline.events(number)]);
  return reviewersFor(team, pr, files, skippedByOwner(events, owner));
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

/** How the engine's question about a conflict it can't fix starts. */
export const CONFLICT_QUESTION = `${header(AUTOMATION, "Needs human")} This PR still conflicts`;

const isAnswered = ({ kind, label }: TimelineEvent): boolean => kind === "unlabeled" && label === REVIEW.askingOwner;

/** What happened on a PR since its last question was answered, or since it opened. */
export const sinceAnswered = (events: readonly TimelineEvent[]): readonly TimelineEvent[] =>
  events.slice(events.findLastIndex(isAnswered) + 1);

/** Whether the team asked something in these events, and only about a conflict. */
export function asksOnlyAboutConflict(events: readonly TimelineEvent[], { bot, engine }: Trust): boolean {
  const questions = events.filter(({ actor, body = "" }) => [bot, engine].includes(actor) && isQuestion(body));
  return (
    questions.length > 0 &&
    questions.every(({ actor, body = "" }) => actor === engine && body.startsWith(CONFLICT_QUESTION))
  );
}

/**
 * Review rounds since the owner last stepped in. A round is one "review: changes requested" that a reviewer
 * added. The engine adding it (for the owner's GitHub review) or the owner clearing "review: asking owner" resets it,
 * unless the question was only about a conflict: the engine clears that one too, and it says nothing about the review.
 */
export function reviewRounds(events: readonly TimelineEvent[], trust: Trust): number {
  let rounds = 0;
  for (const [index, event] of events.entries()) {
    if (isAnswered(event)) {
      if (!asksOnlyAboutConflict(sinceAnswered(events.slice(0, index)), trust)) rounds = 0;
    } else if (event.kind === "labeled" && event.label === REVIEW.changesRequested)
      rounds = event.actor === trust.engine ? 0 : rounds + 1;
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
  return sinceAnswered(events).some((event) => event.kind === "commented" && asks(event));
}
