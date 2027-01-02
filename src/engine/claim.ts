import type { Stage } from "../catalog/catalog.ts";
import type { IssueSummary } from "../github/issues.ts";
import type { PullRequestSummary } from "../github/pull-requests.ts";
import { byPriority, openDependencyOf } from "../issues/issue-facts.ts";
import { AUTOMATION, header } from "../protocol/protocol.ts";
import type { EngineContext } from "./context.ts";
import type { Gates } from "./gates.ts";
import { Intake } from "./intake.ts";
import { WipLimits } from "./wip.ts";

/**
 * Takes the next issue a stage should work on and sets it to "<handle>: working" (CONTRACT.md §5.8).
 * The next issue is the event's issue, or else the most urgent, oldest one in "<handle>: to do" that the
 * intake allows, whose dependencies are closed, that the WIP limits have room for, and that passed every earlier
 * gate. Triage takes an issue whatever it depends on.
 */
export class Claim {
  private readonly context: EngineContext;
  private readonly gates: Gates;

  constructor(context: EngineContext, gates: Gates) {
    this.context = context;
    this.gates = gates;
  }

  async run(stage: Stage, eventIssue?: number): Promise<number | undefined> {
    const { github, log } = this.context;
    const handle = this.context.team.roleOf(stage).handle;
    const [issues, prs] = await Promise.all([github.issues.listOpen(), github.pulls.listOpen()]);
    if (stage.wip === "developer" && this.atPrLimit(prs)) return undefined;
    const queue = `${handle}: to do`;
    const candidates = issues
      .filter((issue) => issue.labels.includes(queue) && (eventIssue === undefined || issue.number === eventIssue))
      .sort(byPriority);
    const open = new Set([...issues, ...prs].map((item) => item.number));
    const limits = new WipLimits(this.context, stage, issues, prs);
    for (const issue of candidates) {
      if (await this.take(issue, stage, open, limits)) return issue.number;
    }
    log(`Nothing ready in "${queue}".`);
    return undefined;
  }

  private atPrLimit(prs: readonly PullRequestSummary[]): boolean {
    const { catalog } = this.context.team;
    const count = prs.filter((pr) => pr.author === catalog.trust.bot).length;
    if (count < catalog.limits.openAgentPrs) return false;
    this.context.log(
      `${count} agent PRs are open, the limit is ${catalog.limits.openAgentPrs}: leaving the queue alone.`,
    );
    return true;
  }

  private async take(
    issue: IssueSummary,
    stage: Stage,
    open: ReadonlySet<number>,
    limits: WipLimits,
  ): Promise<boolean> {
    const { log, statuses, team } = this.context;
    const { handle } = team.roleOf(stage);
    if (!new Intake(team, this.context.owner).allows(issue.author)) {
      log(`#${issue.number} is from ${issue.author}, and this repo's intake takes only the owner's issues.`);
      return false;
    }
    const waitingOn = stage.ignoresDependencies ? undefined : openDependencyOf(issue.body, open);
    if (waitingOn !== undefined) {
      log(`#${issue.number} waits on #${waitingOn}.`);
      await statuses.set(issue.number, `${handle}: backlog`);
      return false;
    }
    if (!(await limits.admit(issue))) return false;
    const blocker = await this.gates.blocker(issue.number, stage);
    if (blocker) return this.sendBack(issue.number, stage, blocker);
    await this.gates.resetStale(issue.number, stage);
    await statuses.set(issue.number, `${handle}: working`);
    log(`Claimed issue #${issue.number} for ${stage.id}.`);
    return true;
  }

  private async sendBack(issue: number, stage: Stage, gated: Stage): Promise<false> {
    const { github, log, statuses, team } = this.context;
    const words = gated.id.replaceAll("-", " ");
    log(`::warning::#${issue} reached ${stage.id} without the owner's ${words} sign-off. Sending it back.`);
    await statuses.set(issue, `${team.roleOf(gated).handle}: asking owner`);
    await github.issues.comment(
      issue,
      `${header(AUTOMATION, "Needs human")} Do you approve the latest ${words} above? The issue reached ${stage.id} ` +
        `without your sign-off, so it's back with the ${team.roleOf(gated).title}. To continue, reply with ` +
        `"approved" on the first line, and any changes to apply on the lines below it. Any other reply says what to change.`,
    );
    return false;
  }
}
