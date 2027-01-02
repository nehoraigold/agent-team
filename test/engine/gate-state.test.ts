import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { gateState, type GateState, type GateView } from "../../src/engine/gate-state.ts";
import type { TimelineEvent } from "../../src/github/issues.ts";

const always: GateView = {
  stageId: "design",
  handle: "designer",
  mode: "always",
  trusted: new Set(["owner", "bot-engine"]),
  otherStatuses: new Set(["pm: to do", "architect: to do", "qa: to do"]),
};
const flagged: GateView = {
  ...always,
  stageId: "tech-plan",
  handle: "architect",
  mode: "when-flagged",
  otherStatuses: new Set(["pm: to do", "designer: to do", "qa: to do"]),
};

let clock = 0;
const on = (label: string, actor = "owner"): TimelineEvent => ({ kind: "labeled", label, actor, at: `t${clock++}` });
const off = (label: string, actor = "owner"): TimelineEvent => ({ kind: "unlabeled", label, actor, at: `t${clock++}` });
const said = (body: string): TimelineEvent => ({ kind: "commented", body, actor: "owner", at: `t${clock++}` });

describe("gateState, always", () => {
  const cases: [string, TimelineEvent[], string][] = [
    ["never at the stage", [on("architect: working")], "untouched"],
    ["worked at the stage", [on("designer: working")], "waiting"],
    ["the owner signed off", [on("designer: working"), on("gate: design signed off")], "cleared"],
    [
      "the owner signed off with changes",
      [on("designer: working"), on("gate: design signed off with changes")],
      "applying changes",
    ],
    [
      "the engine signed off for the owner",
      [on("designer: working"), on("gate: design signed off", "bot-engine")],
      "cleared",
    ],
    ["an agent added the sign-off", [on("designer: working"), on("gate: design signed off", "claude[bot]")], "waiting"],
    ["a minor label no longer counts, from anyone", [on("designer: working"), on("gate: design minor")], "waiting"],
    [
      "the round that applies the owner's changes",
      [
        on("designer: working"),
        on("designer: asking owner"),
        on("gate: design signed off with changes"),
        on("designer: working", "bot-engine"),
      ],
      "applying changes",
    ],
    [
      "a new round after the changes were applied and handed off",
      [
        on("designer: working"),
        on("gate: design signed off with changes"),
        on("designer: working"),
        on("architect: to do"),
        on("designer: working"),
      ],
      "waiting",
    ],
    [
      "an agent's sign-off with changes gives no free round",
      [on("designer: working"), on("gate: design signed off with changes", "claude[bot]"), on("designer: working")],
      "waiting",
    ],
    [
      "the sign-off was removed",
      [on("designer: working"), on("gate: design signed off"), off("gate: design signed off")],
      "waiting",
    ],
    [
      "a new round after the sign-off",
      [on("designer: working"), on("gate: design signed off"), on("designer: working")],
      "waiting",
    ],
    ["a sign-off with no round first", [on("gate: design signed off")], "cleared"],
    ["a removed sign-off with no round first", [off("gate: design signed off")], "untouched"],
    ["an untrusted sign-off with no round first", [on("gate: design signed off", "stranger")], "untouched"],
    ["asking the owner is part of the round", [on("designer: working"), on("designer: asking owner")], "waiting"],
    ["another stage's sign-off", [on("designer: working"), on("gate: tech plan signed off")], "waiting"],
    ["comments change nothing", [on("designer: working"), said("approved")], "waiting"],
  ];
  for (const [name, events, expected] of cases) it(name, () => assert.equal(gateState(events, always), expected));
});

describe("gateState, when-flagged", () => {
  it("lets a plan through that asked nothing", () =>
    assert.equal(gateState([on("architect: working"), on("qa: to do")], flagged), "untouched"));

  it("waits once the stage asked the owner", () =>
    assert.equal(gateState([on("architect: working"), on("architect: asking owner")], flagged), "waiting"));

  it("waits again when the round that applies the changes asks the owner again", () =>
    assert.equal(
      gateState(
        [on("architect: asking owner"), on("gate: tech plan signed off with changes"), on("architect: asking owner")],
        flagged,
      ),
      "waiting",
    ));

  it("clears with the owner's sign-off", () =>
    assert.equal(
      gateState([on("architect: asking owner"), on("gate: tech plan signed off", "bot-engine")], flagged),
      "cleared",
    ));
});

describe("gateState, while the role applies the owner's changes", () => {
  const gates = [
    { gate: always, stage: "design", next: "architect" },
    { gate: flagged, stage: "tech plan", next: "qa" },
  ];
  for (const { gate, stage, next } of gates) {
    const role = gate.handle;
    const signOff = `gate: ${stage} signed off`;
    const withChanges = `${signOff} with changes`;
    const applying = [on(`${role}: working`), on(`${role}: asking owner`), on(withChanges, "bot-engine")];
    const run = on(`${role}: working`);
    const retry = [run, off(`${role}: working`), on(`${role}: to do`), run];
    const cases: [string, TimelineEvent[], GateState][] = [
      ["starts with the owner's sign-off with changes", [], "applying changes"],
      ["lasts through the run that applies them", [run], "applying changes"],
      ["lasts through a retry of that run", retry, "applying changes"],
      ["lasts through blocked", [on(`${role}: blocked`)], "applying changes"],
      ["lasts through on hold and in review", [on("on hold"), on("in review")], "applying changes"],
      ["lasts through another sign-off with changes", [off(withChanges), on(withChanges)], "applying changes"],
      ["lasts when an earlier round's sign-off is removed", [off(signOff)], "applying changes"],
      ["lasts through labels that aren't a status", [on("P1"), on("review: asking owner")], "applying changes"],
      ["ends when the role asks the owner", [run, on(`${role}: asking owner`)], "waiting"],
      ["ends when the label is removed, by anyone", [off(withChanges, "claude[bot]")], "waiting"],
      ["ends with an agent's sign-off", [on(signOff, "claude[bot]")], "waiting"],
      ["ends with an agent's sign-off with changes", [on(withChanges, "claude[bot]")], "waiting"],
      ["clears with the owner's full sign-off", [on(signOff)], "cleared"],
      ["clears with the handoff", [...retry, on(`${next}: to do`)], "cleared"],
      ["doesn't outlive the handoff", [...retry, on(`${next}: to do`), off(withChanges), ...retry], "waiting"],
    ];
    for (const [name, events, expected] of cases)
      it(`${gate.mode}: ${name}`, () => assert.equal(gateState([...applying, ...events], gate), expected));
  }

  it("waits in a new round after the handoff, even while the label is still there", () =>
    assert.equal(
      gateState([on("gate: design signed off with changes"), on("architect: to do"), on("designer: working")], always),
      "waiting",
    ));

  it("never starts from an agent's label, so a handoff after one clears nothing", () =>
    assert.equal(
      gateState(
        [on("designer: working"), on("gate: design signed off with changes", "claude[bot]"), on("architect: to do")],
        always,
      ),
      "waiting",
    ));

  it("waits when the role asks the owner, in always mode too", () =>
    assert.equal(gateState([on("gate: design signed off"), on("designer: asking owner")], always), "waiting"));
});
