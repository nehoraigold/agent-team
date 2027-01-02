import type { IssueSummary } from "../github/issues.ts";
import type { EngineContext } from "./context.ts";

export interface DependencyQueue {
  readonly handle: string;
  readonly state: "to do" | "backlog";
}

/** The stage's queue the issue waits in, or undefined if it isn't waiting or its stage ignores dependencies. */
export function dependencyQueueOf(
  issue: IssueSummary,
  { team, vocabulary }: Pick<EngineContext, "team" | "vocabulary">,
): DependencyQueue | undefined {
  const statuses = vocabulary.find(issue.labels);
  const status = statuses.length === 1 ? statuses[0] : undefined;
  if (status?.kind !== "role" || (status.state !== "to do" && status.state !== "backlog")) return undefined;
  if (team.stageOf(status.handle)!.ignoresDependencies) return undefined;
  return { handle: status.handle, state: status.state };
}
