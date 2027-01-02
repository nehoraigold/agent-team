import type { IssueSummary } from "../github/issues.ts";
import { openDependencyOf } from "../issues/issue-facts.ts";
import type { EngineContext } from "./context.ts";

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
      const queue = this.queueOf(issue);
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

  /** The stage's queue the issue waits in, or undefined if it isn't waiting or its stage ignores dependencies. */
  private queueOf(issue: IssueSummary): { handle: string; state: "to do" | "backlog" } | undefined {
    const statuses = this.context.vocabulary.find(issue.labels);
    const status = statuses.length === 1 ? statuses[0] : undefined;
    if (status?.kind !== "role" || (status.state !== "to do" && status.state !== "backlog")) return undefined;
    if (this.context.team.stageOf(status.handle)!.ignoresDependencies) return undefined;
    return { handle: status.handle, state: status.state };
  }
}
