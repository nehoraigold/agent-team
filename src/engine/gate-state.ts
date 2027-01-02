import type { TimelineEvent } from "../github/issues.ts";
import { gateLabel } from "../protocol/protocol.ts";

export type GateState = "untouched" | "waiting" | "cleared";

/** A gated stage as the timeline sees it. */
export interface GateView {
  readonly stageId: string;
  readonly handle: string;
  readonly mode: "always" | "when-flagged";
  /** Logins whose sign-off labels count: the owner, and the engine, which adds them for the owner. */
  readonly trusted: ReadonlySet<string>;
}

/**
 * Whether an issue passed a gated stage with the owner's sign-off (CONTRACT.md §8).
 * always: working at the stage makes it wait. when-flagged: asking the owner at the stage makes it wait.
 * Only a later sign-off from a trusted login clears it, and removing one makes it wait again. After a sign-off
 * with changes, the role's next round applies them and hands off without asking again, so that round doesn't
 * make the gate wait. A retry of that round still does (#25).
 */
export function gateState(events: readonly TimelineEvent[], gate: GateView): GateState {
  const waitsOn = `${gate.handle}: ${gate.mode === "always" ? "working" : "asking owner"}`;
  const signedOff = gateLabel(gate.stageId, "signed off");
  const withChanges = gateLabel(gate.stageId, "signed off with changes");
  let state: GateState = "untouched";
  let applying = false;
  for (const event of events) {
    const revoke: GateState = state === "untouched" ? "untouched" : "waiting";
    if (event.kind === "labeled" && event.label === waitsOn) {
      if (!(applying && gate.mode === "always")) state = "waiting";
      applying = false;
    } else if (event.label === signedOff || event.label === withChanges) {
      const trusted = event.kind === "labeled" && gate.trusted.has(event.actor);
      state = trusted ? "cleared" : revoke;
      applying = trusted && event.label === withChanges;
    }
  }
  return state;
}

/**
 * Whether a sign-off with changes still waits to be applied: it came after the stage last worked on the issue.
 * A new round at the stage makes any earlier sign-off stale, except that one.
 */
export function changesPending(events: readonly TimelineEvent[], gate: GateView): boolean {
  const withChanges = gateLabel(gate.stageId, "signed off with changes");
  const relevant = events.filter(
    (event) =>
      event.kind === "labeled" &&
      (event.label === `${gate.handle}: working` || (event.label === withChanges && gate.trusted.has(event.actor))),
  );
  return relevant.at(-1)?.label === withChanges;
}
