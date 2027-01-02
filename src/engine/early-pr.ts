import type { Stage } from "../catalog/catalog.ts";
import type { PullRequestSummary } from "../github/pull-requests.ts";
import { isPrFor } from "../issues/issue-facts.ts";
import type { EngineContext } from "./context.ts";

/**
 * The open PR that makes more planning of an issue pointless, if any, such as one the owner opened with /platform.
 * Only the owner's and the agents' PRs count, or anyone's "Closes #N" could take an issue out of its queue. From the
 * build on, an open PR is expected, so it settles nothing.
 */
export function earlyPr(
  { owner, team }: EngineContext,
  issue: number,
  stage: Stage,
  prs: readonly PullRequestSummary[],
): PullRequestSummary | undefined {
  const building = team.stages.find((candidate) => team.roleOf(candidate).builds)!;
  if (!team.stagesBefore(building).includes(stage)) return undefined;
  return prs.find((pr) => [owner, team.catalog.trust.bot].includes(pr.author) && isPrFor(pr, issue));
}
