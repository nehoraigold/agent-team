import type { Stage } from "../catalog/catalog.ts";
import type { PullRequestSummary } from "../github/pull-requests.ts";
import { isPrFor } from "../issues/issue-facts.ts";
import { AREA_PLATFORM } from "../protocol/protocol.ts";
import type { EngineContext } from "./context.ts";
import { isOwnerOrAgent } from "./intake.ts";

/**
 * The open PR that already does the work an issue waits for in this stage, if any, such as one the owner opened with
 * /platform. Only the owner's and the agents' PRs count, or anyone's "Closes #N" could take an issue out of its queue.
 * At the build, only a platform PR counts: the developer's own is expected there, as when the owner sent the issue back.
 */
export function earlyPr(
  { owner, team }: EngineContext,
  issue: number,
  stage: Stage,
  prs: readonly PullRequestSummary[],
): PullRequestSummary | undefined {
  const building = team.stages.find((candidate) => team.roleOf(candidate).builds)!;
  const planning = team.stagesBefore(building).includes(stage);
  if (!planning && stage !== building) return undefined;
  return prs.find(
    (pr) =>
      isPrFor(pr, issue) && isOwnerOrAgent(pr.author, team, owner) && (planning || pr.labels.includes(AREA_PLATFORM)),
  );
}
