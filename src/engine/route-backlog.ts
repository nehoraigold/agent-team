import type { EngineContext } from "./context.ts";
import { WipRules } from "./wip.ts";

/** Moves backlog issues to "to do" while the WIP limits have room. Agents never count the work themselves. */
export class RouteBacklog {
  private readonly context: EngineContext;

  constructor(context: EngineContext) {
    this.context = context;
  }

  /** How many issues it moved. */
  async run(eventIssue?: number): Promise<number> {
    const { github, log, statuses, team, vocabulary } = this.context;
    const [issues, prs] = await Promise.all([github.issues.listOpen(), github.pulls.listOpen()]);
    const rules = new WipRules(team, vocabulary);
    log(rules.line(rules.usage(issues, prs)));
    const admissions = rules.admissions(issues, prs, eventIssue);
    for (const admission of admissions) await statuses.set(admission.issue, admission.status);
    return admissions.length;
  }
}
