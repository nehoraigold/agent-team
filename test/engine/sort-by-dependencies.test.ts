import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SortByDependencies } from "../../src/engine/sort-by-dependencies.ts";
import { engineFor } from "../support/engine.ts";
import { FakeGitHub } from "../support/fake-github.ts";

async function sort(github: FakeGitHub) {
  const { context, io } = await engineFor("backend", github);
  return { ready: await new SortByDependencies(context).run(), lines: io.lines };
}

describe("SortByDependencies", () => {
  it("keeps an issue in backlog while an issue or PR it depends on is open, whatever its priority", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 1, labels: ["on hold"] })
      .addPr({ number: 20 })
      .addIssue({ number: 2, labels: ["P0", "qa: to do"], body: "Depends on: #1" })
      .addIssue({ number: 3, labels: ["platform: to do"], body: "Depends on: #20" })
      .addIssue({ number: 4, labels: ["architect: backlog"], body: "Depends on: #1" });
    const { ready, lines } = await sort(github);
    assert.equal(ready, 0);
    assert.deepEqual(github.labelsOf(2), ["P0", "qa: backlog"]);
    assert.deepEqual(github.labelsOf(3), ["platform: backlog"]);
    assert.deepEqual(github.labelsOf(4), ["architect: backlog"]);
    assert.ok(lines.includes("#2 waits on #1."));
  });

  it("moves an issue to to do once everything it depends on closed, or if it depends on nothing", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 1, open: false })
      .addIssue({ number: 2, labels: ["P3", "qa: backlog"], body: "Depends on: #1" })
      .addIssue({ number: 3, labels: ["developer: backlog"] });
    assert.equal((await sort(github)).ready, 2);
    assert.deepEqual([github.labelsOf(2), github.labelsOf(3)], [["P3", "qa: to do"], ["developer: to do"]]);
  });

  it("leaves triage, every other status and an issue with two statuses alone", async () => {
    const labels = [["pm: to do"], ["qa: working"], ["qa: asking owner"], ["on hold"], [], ["qa: to do", "on hold"]];
    const github = new FakeGitHub().addIssue({ number: 1, labels: ["in review"] });
    labels.forEach((own, i) => github.addIssue({ number: i + 2, labels: own, body: "Depends on: #1" }));
    assert.equal((await sort(github)).ready, 0);
    labels.forEach((own, i) => assert.deepEqual(github.labelsOf(i + 2), own));
  });
});
