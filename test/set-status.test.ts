import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SetStatus, SetStatusError } from "../src/commands/set-status.ts";
import { StatusVocabulary } from "../src/status/status-vocabulary.ts";
import { TransitionPolicy } from "../src/status/transition-policy.ts";
import { FakeIssueLabels } from "./support/fakes.ts";
import { teamFor } from "./support/team.ts";

async function setup(issues: Record<number, string[]>) {
  const team = await teamFor("backend");
  const labels = new FakeIssueLabels(issues);
  const command = new SetStatus(
    labels,
    new StatusVocabulary(team),
    new TransitionPolicy(team, team.catalog.transitions),
  );
  return { labels, command };
}

describe("SetStatus", () => {
  it("swaps the status in one request and keeps every other label", async () => {
    const { labels, command } = await setup({ 7: ["type: feature", "P2", "pm: working", "review: asking owner"] });
    assert.equal(await command.run(7, "architect: to do", "agent"), '#7: "pm: working" → "architect: to do".');
    assert.deepEqual(labels.replaced, [
      { issue: 7, labels: ["type: feature", "P2", "review: asking owner", "architect: to do"] },
    ]);
  });

  it("gives a new issue its first status", async () => {
    const { labels, command } = await setup({});
    assert.equal(await command.run(3, "pm: to do", "owner"), '#3: no status → "pm: to do".');
    assert.deepEqual(labels.issues.get(3), ["pm: to do"]);
  });

  it("does nothing when the issue already has that status", async () => {
    const { labels, command } = await setup({ 7: ["qa: working"] });
    assert.equal(await command.run(7, "qa: working", "engine"), '#7 is already "qa: working".');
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
      await assert.rejects(command.run(7, target, "agent"), new SetStatusError(message));
      assert.deepEqual(labels.replaced, []);
    });
  }
});
