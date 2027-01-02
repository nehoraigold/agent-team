import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { changesPending, gateState, type GateView } from "../../src/engine/gate-state.ts";
import type { TimelineEvent } from "../../src/github/issues.ts";

const always: GateView = {
  stageId: "design",
  handle: "designer",
  mode: "always",
  trusted: new Set(["owner", "bot-engine"]),
};
const flagged: GateView = { ...always, stageId: "tech-plan", handle: "architect", mode: "when-flagged" };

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
      "cleared",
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
      "cleared",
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

describe("changesPending", () => {
  it("keeps a sign-off with changes given after the stage's last round", () =>
    assert.equal(changesPending([on("designer: working"), on("gate: design signed off with changes")], always), true));

  it("drops one the stage has already had a round since", () =>
    assert.equal(changesPending([on("gate: design signed off with changes"), on("designer: working")], always), false));

  it("ignores one an agent added", () =>
    assert.equal(
      changesPending([on("designer: working"), on("gate: design signed off with changes", "claude[bot]")], always),
      false,
    ));

  it("is false with no history", () => assert.equal(changesPending([], always), false));
});
