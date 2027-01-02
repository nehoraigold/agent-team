import { dependenciesOf, openDependencyOf } from "../issues/issue-facts.ts";
import type { EngineContext } from "./context.ts";
import { dependencyQueueOf } from "./dependency-queue.ts";

/** The issues that waited in a stage's queue for this closed one, and now wait on nothing else. */
export async function unblockedBy(closed: number, context: EngineContext): Promise<readonly number[]> {
  const { github } = context;
  const [issues, prs] = await Promise.all([github.issues.listOpen(), github.pulls.listOpen()]);
  const open = new Set([...issues, ...prs].map((item) => item.number));
  open.delete(closed); // GitHub's list can lag behind the event.
  return issues
    .filter((issue) => dependencyQueueOf(issue, context) && dependenciesOf(issue.body).includes(closed))
    .filter(({ body }) => openDependencyOf(body, open) === undefined)
    .map((issue) => issue.number);
}
