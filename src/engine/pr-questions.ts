import type { Trust } from "../catalog/catalog.ts";
import type { TimelineEvent } from "../github/issues.ts";
import { AUTOMATION, REVIEW, header, isQuestion } from "../protocol/protocol.ts";

/** How the engine's question about a conflict it can't fix starts. */
export const CONFLICT_QUESTION = `${header(AUTOMATION, "Needs human")} This PR still conflicts`;

export const isAnswered = ({ kind, label }: TimelineEvent): boolean =>
  kind === "unlabeled" && label === REVIEW.askingOwner;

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
