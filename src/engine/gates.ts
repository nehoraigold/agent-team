import type { Stage } from "../catalog/catalog.ts";
import { gateLabel } from "../protocol/protocol.ts";
import { formatStatus } from "../status/status.ts";
import type { EngineContext } from "./context.ts";
import { gateState, type GateView } from "./gate-state.ts";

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

  /** At the start of a run at a gated stage, drops the sign-offs it makes stale, but not one it has to apply. */
  async resetStale(issue: number, stage: Stage): Promise<void> {
    if (this.context.team.gateMode(stage) === "off") return;
    const state = gateState(await this.context.github.timeline.events(issue), this.view(stage));
    const stale = [gateLabel(stage.id, "signed off")];
    if (state !== "applying changes") stale.push(gateLabel(stage.id, "signed off with changes"));
    for (const label of stale) await this.context.github.issues.removeLabel(issue, label);
  }

  private view(stage: Stage): GateView {
    const { team, owner, vocabulary } = this.context;
    const { handle } = team.roleOf(stage);
    const others = vocabulary.all().filter((status) => status.kind === "role" && status.handle !== handle);
    return {
      stageId: stage.id,
      handle,
      mode: team.gateMode(stage) === "always" ? "always" : "when-flagged",
      trusted: new Set([owner, team.catalog.trust.engine]),
      otherStatuses: new Set(others.map(formatStatus)),
    };
  }
}
