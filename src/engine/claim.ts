import type { Stage } from "../catalog/catalog.ts";
import { AUTOMATION, header } from "../protocol/protocol.ts";
import type { EngineContext } from "./context.ts";
import type { Gates } from "./gates.ts";
import { StageQueue, type Readiness } from "./stage-queue.ts";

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
    const queue = await StageQueue.read(this.context, this.gates, stage);
    const candidates = queue.issues.filter((issue) => eventIssue === undefined || issue.number === eventIssue);
    for (const issue of candidates) {
      if (await this.take(issue.number, stage, await queue.readiness(issue))) return issue.number;
    }
    this.context.log(`Nothing ready in "${this.context.team.roleOf(stage).handle}: to do".`);
    return undefined;
  }

  private async take(issue: number, stage: Stage, readiness: Readiness): Promise<boolean> {
    const { log, statuses, team } = this.context;
    const { handle } = team.roleOf(stage);
    switch (readiness.kind) {
      case "later":
        return false;
      case "waits":
        await statuses.set(issue, `${handle}: backlog`);
        return false;
      case "not signed off":
        return this.sendBack(issue, stage, readiness.gated);
      case "ready":
        await this.gates.resetStale(issue, stage);
        await statuses.set(issue, `${handle}: working`);
        log(`Claimed issue #${issue} for ${stage.id}.`);
        return true;
    }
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
