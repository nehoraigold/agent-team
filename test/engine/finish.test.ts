import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Finish, unfinishedSinceOwner } from "../../src/engine/finish.ts";
import type { RunOutcome } from "../../src/engine/run-outcome.ts";
import { FakeGitHub } from "../support/fake-github.ts";
import { ENGINE, engineFor } from "../support/engine.ts";

const URL = "https://github.com/o/r/actions/runs/1";

async function finish(github: FakeGitHub, stageId: string, issue: number, outcome: RunOutcome) {
  const { context, io, team } = await engineFor("backend", github);
  const finished = await new Finish(context).run(team.stageById(stageId)!, issue, outcome, URL);
  return { finished, lines: io.lines };
}

describe("Finish", () => {
  it("is done when the agent handed the issue off", async () => {
    const github = new FakeGitHub().addIssue({ number: 2, labels: ["qa: to do"] });
    const { finished, lines } = await finish(github, "tech-plan", 2, { step: "success" });
    assert.equal(finished, true);
    assert.deepEqual(lines, ["#2 moved on (qa: to do)."]);
  });

  it("is done when the issue closed, or has no status", async () => {
    const closed = new FakeGitHub().addIssue({ number: 2, labels: ["architect: working"], open: false });
    assert.equal((await finish(closed, "tech-plan", 2, { step: "success" })).finished, true);
    const bare = new FakeGitHub().addIssue({ number: 2 });
    assert.deepEqual((await finish(bare, "tech-plan", 2, { step: "success" })).lines, ["#2 moved on (no status)."]);
  });

  it("moves a builder's issue to in review when its PR is open, by closing reference or by branch", async () => {
    const byReference = new FakeGitHub()
      .addIssue({ number: 2, labels: ["developer: working"] })
      .addPr({ number: 9, closes: [2], headRef: "x" });
    assert.equal((await finish(byReference, "develop", 2, { step: "success" })).finished, true);
    assert.deepEqual(byReference.labelsOf(2), ["in review"]);

    const byBranch = new FakeGitHub()
      .addIssue({ number: 2, labels: ["developer: working"] })
      .addPr({ number: 9, headRef: "claude/2-fix" });
    await finish(byBranch, "develop", 2, { step: "success" });
    assert.deepEqual(byBranch.labelsOf(2), ["in review"]);
  });

  it("ignores a fork's PR on the builder's branch name", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 2, labels: ["developer: working"] })
      .addPr({ number: 9, headRef: "claude/2-fix", fromFork: true });
    assert.equal((await finish(github, "develop", 2, { step: "success" })).finished, false);
    assert.deepEqual(github.labelsOf(2), ["developer: to do"]);
  });

  it("sends an unfinished run's issue back to to do and retries it at once", async () => {
    const github = new FakeGitHub().addIssue({ number: 2, labels: ["architect: working"] });
    const { finished, lines } = await finish(github, "tech-plan", 2, { step: "success" });
    assert.equal(finished, false);
    assert.deepEqual(github.labelsOf(2), ["architect: to do"]);
    assert.deepEqual(github.commentsOn(2), [
      `**[Automation] Unfinished run:** (1 of 3) it ended without a handoff, a question or a PR. [Run](${URL}) Retrying now.`,
    ]);
    assert.deepEqual(github.dispatched, [{ workflow: "agent-pipeline.yml", inputs: {} }]);
    assert.match(lines.at(-1)!, /^::error::The architect ended without finishing #2/);
  });

  it("asks the owner at the limit, counting only since the owner last answered, in either header format", async () => {
    const github = new FakeGitHub().addIssue({ number: 2, labels: ["architect: working"] });
    const unfinished = (n: number) => ({
      kind: "commented" as const,
      body: `**[Automation] Unfinished run (${n} of 3): x.**`,
      actor: ENGINE,
    });
    github
      .record(2, unfinished(1))
      .record(2, unfinished(2))
      .record(2, { kind: "unlabeled", label: "architect: asking owner" });
    // One from before the header had its colon, one after.
    github
      .record(2, unfinished(1))
      .record(2, { ...unfinished(2), body: "**[Automation] Unfinished run:** (2 of 3) x." });
    await finish(github, "tech-plan", 2, { step: "failure" });
    assert.deepEqual(github.labelsOf(2), ["architect: asking owner"]);
    assert.match(github.commentsOn(2).at(-2)!, /Unfinished run:\*\* \(3 of 3\) it stopped before it finished/);
    assert.match(github.commentsOn(2).at(-1)!, /^\*\*\[Automation\] Needs human:\*\* The architect keeps stopping/);
    assert.deepEqual(github.dispatched, []);
  });

  it("doesn't count a run that failed for a reason outside the agent", async () => {
    const github = new FakeGitHub().addIssue({ number: 2, labels: ["architect: working"] });
    const { finished, lines } = await finish(github, "tech-plan", 2, {
      step: "failure",
      result: { subtype: "error_during_execution", isError: true },
    });
    assert.equal(finished, false);
    assert.deepEqual(github.labelsOf(2), ["architect: to do"]);
    assert.deepEqual(github.commentsOn(2), []);
    assert.match(lines.at(-1)!, /^::warning::The architect's run on #2 failed: it failed \(error_during_execution\)/);
  });
});

describe("unfinishedSinceOwner", () => {
  it("counts only the engine's unfinished-run comments", () => {
    const at = "t";
    assert.equal(
      unfinishedSinceOwner(
        [
          { kind: "commented", actor: "owner", body: "**[Automation] Unfinished run (1 of 3)", at },
          { kind: "commented", actor: ENGINE, body: "something else", at },
          { kind: "commented", actor: ENGINE, body: "**[Automation] Unfinished run (1 of 3)", at },
          { kind: "unlabeled", actor: ENGINE, label: "qa: to do", at },
          { kind: "commented", actor: ENGINE, at },
        ],
        ENGINE,
      ),
      1,
    );
  });
});
