import type { TimelineEvent } from "../github/issues.ts";
import { gateLabel } from "../protocol/protocol.ts";

/**
 * Where a gated stage stands with the owner. Only "waiting" holds back a later stage. "applying changes" lasts
 * from a sign-off with changes until the stage hands the issue off or asks the owner again.
 */
export type GateState = "untouched" | "waiting" | "applying changes" | "cleared";

/** A gated stage as the timeline sees it. */
export interface GateView {
  readonly stageId: string;
  readonly handle: string;
  readonly mode: "always" | "when-flagged";
  /** Logins whose sign-off labels count: the owner, and the engine, which adds them for the owner. */
  readonly trusted: ReadonlySet<string>;
  /** Every other role's status labels. One of them means this stage handed the issue off. */
  readonly otherStatuses: ReadonlySet<string>;
}

/**
 * Whether an issue passed a gated stage with the owner's sign-off (CONTRACT.md §8).
 * Asking the owner at the stage makes it wait, and so does working there if the mode is always. Only a later
 * sign-off from a trusted login clears it, and removing one makes it wait again. A sign-off with changes lasts
 * through every run that applies them, so a retry doesn't ask the owner again, but not past the handoff.
 */
export function gateState(events: readonly TimelineEvent[], gate: GateView): GateState {
  return events.reduce<GateState>((state, event) => {
    if (event.kind === "labeled") return afterAdding(state, event.label!, event.actor, gate);
    if (event.kind === "unlabeled") return afterRemoving(state, event.label!, gate);
    return state;
  }, "untouched");
}

function afterAdding(state: GateState, label: string, actor: string, gate: GateView): GateState {
  switch (label) {
    case `${gate.handle}: asking owner`:
      return "waiting";
    case `${gate.handle}: working`:
      return gate.mode === "always" && state !== "applying changes" ? "waiting" : state;
    case gateLabel(gate.stageId, "signed off with changes"):
      return gate.trusted.has(actor) ? "applying changes" : revoked(state);
    case gateLabel(gate.stageId, "signed off"):
      return gate.trusted.has(actor) ? "cleared" : revoked(state);
    default:
      return state === "applying changes" && gate.otherStatuses.has(label) ? "cleared" : state;
  }
}

function afterRemoving(state: GateState, label: string, gate: GateView): GateState {
  switch (label) {
    case gateLabel(gate.stageId, "signed off with changes"):
      return revoked(state);
    case gateLabel(gate.stageId, "signed off"):
      // While the role applies changes, this one is left over from an earlier round.
      return state === "applying changes" ? state : revoked(state);
    default:
      return state;
  }
}

const revoked = (state: GateState): GateState => (state === "untouched" ? "untouched" : "waiting");
