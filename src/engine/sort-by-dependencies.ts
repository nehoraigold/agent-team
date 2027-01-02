import { openDependencyOf } from "../issues/issue-facts.ts";
import type { EngineContext } from "./context.ts";
import { dependencyQueueOf } from "./dependency-queue.ts";

/**
 * Keeps "<handle>: backlog" true: an issue is there exactly while an issue or PR on its "Depends on:" line is
 * open, and otherwise waits in "<handle>: to do". Nobody sorts the two by hand.
 */
export class SortByDependencies {
  private readonly context: EngineContext;

  constructor(context: EngineContext) {
    this.context = context;
  }

  /** How many issues became ready. */
  async run(): Promise<number> {
    const { github, log, statuses } = this.context;
    const [issues, prs] = await Promise.all([github.issues.listOpen(), github.pulls.listOpen()]);
    const open = new Set([...issues, ...prs].map((item) => item.number));
    let ready = 0;
    for (const issue of issues) {
      const queue = dependencyQueueOf(issue, this.context);
      if (!queue) continue;
      const waitingOn = openDependencyOf(issue.body, open);
      const state = waitingOn === undefined ? "to do" : "backlog";
      if (state === queue.state) continue;
      if (waitingOn !== undefined) log(`#${issue.number} waits on #${waitingOn}.`);
      else ready++;
      await statuses.set(issue.number, `${queue.handle}: ${state}`);
    }
    return ready;
  }
}
