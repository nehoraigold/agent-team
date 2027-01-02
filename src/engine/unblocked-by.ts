import { dependenciesOf, openDependencyOf } from "../issues/issue-facts.ts";
import type { EngineContext } from "./context.ts";

/** The issues that waited in a stage's queue for this closed one, and now wait on nothing else. */
export async function unblockedBy(closed: number, { github, vocabulary }: EngineContext): Promise<readonly number[]> {
  const [issues, prs] = await Promise.all([github.issues.listOpen(), github.pulls.listOpen()]);
  const open = new Set([...issues, ...prs].map((item) => item.number));
  open.delete(closed); // GitHub's list can lag behind the event.
  const waits = (labels: readonly string[]) =>
    vocabulary.find(labels).some((status) => status.kind === "role" && ["to do", "backlog"].includes(status.state));
  return issues
    .filter(({ body, labels }) => waits(labels) && dependenciesOf(body).includes(closed))
    .filter(({ body }) => openDependencyOf(body, open) === undefined)
    .map((issue) => issue.number);
}
