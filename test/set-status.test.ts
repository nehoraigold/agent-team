import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MoveConditionError, MoveConditions } from "../src/commands/move-conditions.ts";
import { SetStatus, SetStatusError } from "../src/commands/set-status.ts";
import { StatusVocabulary } from "../src/status/status-vocabulary.ts";
import { TransitionPolicy } from "../src/status/transition-policy.ts";
import { FakeGitHub } from "./support/fake-github.ts";
import { FakeIssueLabels } from "./support/fakes.ts";
import { teamFor } from "./support/team.ts";

/** github holds the issues' bodies and comments; labels, their status labels. */
async function setup(issues: Record<number, string[]>, github = new FakeGitHub()) {
  const team = await teamFor("backend");
  const labels = new FakeIssueLabels(issues);
  const command = new SetStatus(
    labels,
    new StatusVocabulary(team),
    new TransitionPolicy(team, team.catalog.transitions),
    new MoveConditions(github),
    (handle) => team.headerOf(handle),
  );
  return { labels, command, github };
}

describe("SetStatus", () => {
  it("swaps the status in one request and keeps every other label", async () => {
    const { labels, command } = await setup({ 7: ["type: feature", "P2", "pm: working", "review: asking owner"] });
    assert.equal(
      await command.run(7, "architect: to do", { actor: "agent" }),
      '#7: "pm: working" → "architect: to do".',
    );
    assert.deepEqual(labels.replaced, [
      { issue: 7, labels: ["type: feature", "P2", "review: asking owner", "architect: to do"] },
    ]);
  });

  it("gives a new issue its first status", async () => {
    const { labels, command } = await setup({});
    assert.equal(await command.run(3, "pm: to do", { actor: "owner" }), '#3: no status → "pm: to do".');
    assert.deepEqual(labels.issues.get(3), ["pm: to do"]);
  });

  it("does nothing when the issue already has that status", async () => {
    const { labels, command } = await setup({ 7: ["qa: working"] });
    assert.equal(await command.run(7, "qa: working", { actor: "engine" }), '#7 is already "qa: working".');
    assert.deepEqual(labels.replaced, []);
  });

  const refusals: [string, Record<number, string[]>, string, string][] = [
    ["a label that isn't a status", {}, "ready-for-dev", '"ready-for-dev" isn\'t a status in this repo.'],
    ["a role this repo doesn't have", {}, "designer: to do", '"designer: to do" isn\'t a status in this repo.'],
    ["a review label", {}, "review: asking owner", '"review: asking owner" isn\'t a status in this repo.'],
    [
      "an issue with two statuses",
      { 7: ["pm: working", "qa: to do"] },
      "architect: to do",
      '#7 has 2 statuses ("pm: working", "qa: to do"). Leave it one, then retry.',
    ],
    [
      "a skipped stage",
      { 7: ["pm: working"] },
      "qa: to do",
      '#7: No rule allows a move from "pm: working" to "qa: to do".',
    ],
  ];
  for (const [what, issues, target, message] of refusals) {
    it(`refuses ${what} and changes nothing`, async () => {
      const { labels, command } = await setup(issues);
      await assert.rejects(command.run(7, target, { actor: "agent" }), new SetStatusError(message));
      assert.deepEqual(labels.replaced, []);
    });
  }

  describe('a move to the role\'s own "backlog", which waits on another issue', () => {
    const waiting = () =>
      new FakeGitHub()
        .addIssue({ number: 7, body: "Spec\nDepends on: #3, #4" })
        .addIssue({ number: 3, open: false })
        .addIssue({ number: 4 });

    it("posts the reason first, as the role holding the issue, then swaps the status", async () => {
      const { labels, command, github } = await setup({ 7: ["developer: working"] }, waiting());
      assert.equal(
        await command.run(7, "developer: backlog", { actor: "agent" }, " Needs #4's API first. "),
        '#7: "developer: working" → "developer: backlog".',
      );
      assert.deepEqual(github.commentsOn(7), ["**[Developer] Waiting:** Needs #4's API first."]);
      assert.deepEqual(labels.issues.get(7), ["developer: backlog"]);
    });

    it("keeps the reason on record when the swap then fails", async () => {
      const { labels, command, github } = await setup({ 7: ["developer: working"] }, waiting());
      labels.replace = () => Promise.reject(new Error("HTTP 502"));
      await assert.rejects(
        command.run(7, "developer: backlog", { actor: "agent" }, "Needs #4."),
        new Error("HTTP 502"),
      );
      assert.deepEqual(github.commentsOn(7), ["**[Developer] Waiting:** Needs #4."]);
      assert.deepEqual(labels.issues.get(7), ["developer: working"]);
    });

    const openDependencies: [string, FakeGitHub][] = [
      ["an open issue beside one that doesn't exist", waiting().addIssue({ number: 7, body: "Depends on: #999, #4" })],
      ["an open PR", new FakeGitHub().addIssue({ number: 7, body: "Depends on: #8" }).addPr({ number: 8 })],
    ];
    for (const [what, github] of openDependencies) {
      it(`accepts ${what} as an open dependency, as the engine does`, async () => {
        const { labels, command } = await setup({ 7: ["developer: working"] }, github);
        await command.run(7, "developer: backlog", { actor: "agent" }, "Waits.");
        assert.deepEqual(labels.issues.get(7), ["developer: backlog"]);
      });
    }

    const refusals: [string, string | undefined, FakeGitHub, string][] = [
      [
        "when the only dependency doesn't exist",
        "Waits on #999.",
        new FakeGitHub().addIssue({ number: 7, body: "Depends on: #999" }),
        "names an open issue",
      ],
      ["without a reason", undefined, waiting(), 'this move needs --reason "<why>"'],
      ["with a blank reason", "  ", waiting(), 'this move needs --reason "<why>"'],
      [
        "when no dependency is open",
        "Waits on #3.",
        waiting().addIssue({ number: 4, open: false }),
        "names an open issue",
      ],
      ["when the body names no dependency", "Waits.", new FakeGitHub().addIssue({ number: 7 }), "names an open issue"],
    ];
    for (const [what, reason, github, message] of refusals) {
      it(`refuses it ${what}, and posts nothing`, async () => {
        const { labels, command } = await setup({ 7: ["developer: working"] }, github);
        await assert.rejects(command.run(7, "developer: backlog", { actor: "agent" }, reason), (error: Error) => {
          assert.ok(error instanceof MoveConditionError);
          assert.match(error.message, new RegExp(`^#7: .*${message.replace(/[()"<>]/g, ".")}`));
          return true;
        });
        assert.deepEqual([labels.replaced, github.commentsOn(7)], [[], []]);
      });
    }

    it("still lets the engine send back a failed run, with no reason", async () => {
      const { labels, command } = await setup({ 7: ["developer: working"] });
      await command.run(7, "developer: to do", { actor: "engine" });
      assert.deepEqual(labels.issues.get(7), ["developer: to do"]);
    });

    it("puts an issue on hold with only a reason, needing no open dependency", async () => {
      const github = new FakeGitHub().addIssue({ number: 7, body: "Spec, with no dependency" });
      const { labels, command } = await setup({ 7: ["pm: working"] }, github);
      await command.run(7, "on hold", { actor: "agent" }, "The owner said to wait on #7.");
      assert.deepEqual(github.commentsOn(7), ["**[PM] Waiting:** The owner said to wait on #7."]);
      assert.deepEqual(labels.issues.get(7), ["on hold"]);
    });

    it("refuses a reason on a move that takes none", async () => {
      const { labels, command } = await setup({ 7: ["pm: working"] });
      await assert.rejects(
        command.run(7, "architect: to do", { actor: "agent" }, "Because."),
        new MoveConditionError("#7: this move takes no --reason."),
      );
      assert.deepEqual(labels.replaced, []);
    });
  });

  describe("with the calling agent's role", () => {
    it("lets the agent move its own role's issue, and file a new one", async () => {
      const { labels, command } = await setup({ 7: ["architect: working"] });
      await command.run(7, "qa: to do", { actor: "agent", handle: "architect" });
      await command.run(8, "pm: to do", { actor: "agent", handle: "architect" });
      assert.deepEqual([labels.issues.get(7), labels.issues.get(8)], [["qa: to do"], ["pm: to do"]]);
    });

    it("refuses a move from another role's status, even one the rules allow", async () => {
      const { labels, command } = await setup({ 7: ["pm: working"] });
      await assert.rejects(
        command.run(7, "developer: to do", { actor: "agent", handle: "architect" }),
        new SetStatusError('#7: the architect may move only its own issues, not one in "pm: working".'),
      );
      assert.deepEqual(labels.replaced, []);
    });

    it("leaves the engine unchecked", async () => {
      const { labels, command } = await setup({ 7: ["qa: to do"] });
      await command.run(7, "qa: working", { actor: "engine", handle: "architect" });
      assert.deepEqual(labels.issues.get(7), ["qa: working"]);
    });
  });
});
