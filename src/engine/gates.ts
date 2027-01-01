import type { Stage } from "../catalog/catalog.ts";
import type { TimelineEvent } from "../github/issues.ts";
import { gateLabel } from "../protocol/protocol.ts";
import type { EngineContext } from "./context.ts";
import { changesPending, gateState, type GateView } from "./gate-state.ts";

/** Enforces the owner's sign-off on gated stages, inline in the engine so agents can't skip it (CONTRACT.md §8). */
export class Gates {
  private readonly context: EngineContext;

  constructor(context: EngineContext) {
    this.context = context;
  }

  /** The gated stage before this one that the issue went through without the owner's sign-off, if any. */
  async blocker(issue: number, stage: Stage): Promise<Stage | undefined> {
    const { team } = this.context;
    const earlier = team.stagesBefore(stage).filter((candidate) => team.gateMode(candidate) !== "off");
    if (earlier.length === 0) return undefined;
    const events = await this.context.github.timeline.events(issue);
    return earlier.find((gated) => gateState(events, this.view(gated)) === "waiting");
  }

  /** At the start of a new round at a gated stage, drops sign-offs it makes stale. */
  async resetStale(issue: number, stage: Stage): Promise<void> {
    if (this.context.team.gateMode(stage) === "off") return;
    const events: readonly TimelineEvent[] = await this.context.github.timeline.events(issue);
    const stale = [gateLabel(stage.id, "signed off"), gateLabel(stage.id, "minor")];
    if (!changesPending(events, this.view(stage))) stale.push(gateLabel(stage.id, "signed off with changes"));
    for (const label of stale) await this.context.github.issues.removeLabel(issue, label);
  }

  private view(stage: Stage): GateView {
    const { team, owner } = this.context;
    return {
      stageId: stage.id,
      handle: team.roleOf(stage).handle,
      mode: team.gateMode(stage) === "always" ? "always" : "when-flagged",
      trusted: new Set([owner, team.catalog.trust.engine]),
    };
  }
}
