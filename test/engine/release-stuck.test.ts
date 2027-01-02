import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { WorkflowRun } from "../../src/github/actions.ts";
import { Finish } from "../../src/engine/finish.ts";
import { ReleaseStuck, claimedAt } from "../../src/engine/release-stuck.ts";
import { FakeGitHub } from "../support/fake-github.ts";
import { engineFor } from "../support/engine.ts";

const RUNS = "https://github.com/o/r/actions/workflows/agent-pipeline.yml";

/** A pipeline run. The fake timeline stamps events from 2026-01-01T00:00:01Z, one second apart. */
const pipelineRun = (fields: Partial<WorkflowRun>) => ({
  workflow: "agent-pipeline.yml",
  id: 100,
  title: "Agent pipeline",
  event: "schedule",
  headBranch: "main",
  headSha: "s1",
  url: "https://github.com/owner/repo/actions/runs/1",
  fromFork: false,
  status: "in_progress",
  conclusion: null,
  attempt: 1,
  createdAt: "2026-01-01T01:00:00Z",
  ...fields,
});

async function release(github: FakeGitHub) {
  const { context, io } = await engineFor("backend", github);
  await new ReleaseStuck(context, new Finish(context)).run("2025-12-01T00:00:00Z", RUNS);
  return io.lines;
}

/** An issue that a run claimed: its "working" label is on the timeline. */
function claimed(github: FakeGitHub, number: number, status: string): FakeGitHub {
  return github.addIssue({ number, labels: [status] }).record(number, { kind: "labeled", label: status });
}

describe("ReleaseStuck", () => {
  it("finishes for a lost run: back to to do, counted as unfinished, with a link to the runs", async () => {
    const github = claimed(new FakeGitHub(), 7, "qa: working");
    github.workflowRuns.push(
      pipelineRun({ status: "completed", conclusion: "failure", createdAt: "2025-12-31T00:00:00Z" }),
    );
    await release(github);
    assert.deepEqual(github.labelsOf(7), ["qa: to do"]);
    assert.equal(
      github.commentsOn(7)[0],
      `**[Automation] Unfinished run:** (1 of 3) its run ended without sending the issue back. [Run](${RUNS}) Retrying now.`,
    );
  });

  it("moves a developer's issue to in review when its lost run had opened the PR", async () => {
    const github = claimed(new FakeGitHub(), 7, "developer: working").addPr({ number: 9, closes: [7] });
    await release(github);
    assert.deepEqual([github.labelsOf(7), github.commentsOn(7)], [["in review"], []]);
  });

  it("leaves an issue that an unfinished run created at or before its claim may hold, such as this sweep's", async () => {
    const github = claimed(new FakeGitHub(), 7, "qa: working");
    github.workflowRuns.push(pipelineRun({ createdAt: "2025-12-31T00:00:00Z" }));
    assert.deepEqual(await release(github), ['Left #7 in "working": run 100 may hold it.']);
    assert.deepEqual(github.labelsOf(7), ["qa: working"]);
  });

  it("leaves an issue whose claim came at the very second its run was created", async () => {
    const github = claimed(new FakeGitHub(), 7, "qa: working");
    github.workflowRuns.push(pipelineRun({ createdAt: github.eventsOf(7)[0]!.at }));
    await release(github);
    assert.deepEqual(github.labelsOf(7), ["qa: working"]);
  });

  it("releases despite an unfinished run created after the claim, which can't hold it", async () => {
    const github = claimed(new FakeGitHub(), 7, "qa: working");
    github.workflowRuns.push(pipelineRun({}));
    await release(github);
    assert.deepEqual(github.labelsOf(7), ["qa: to do"]);
  });

  it("looks only at runs that can claim an issue", async () => {
    const github = claimed(new FakeGitHub(), 7, "qa: working");
    github.workflowRuns.push(pipelineRun({ event: "pull_request", createdAt: "2025-12-31T00:00:00Z" }));
    await release(github);
    assert.deepEqual(github.labelsOf(7), ["qa: to do"]);
  });

  it("leaves an issue whose claim isn't on its timeline, two statuses, or the platform engineer's work", async () => {
    const github = new FakeGitHub().addIssue({ number: 7, labels: ["qa: working"] });
    claimed(github, 8, "platform: working");
    claimed(github, 9, "qa: working").addIssue({ number: 9, labels: ["qa: working", "architect: to do"] });
    assert.deepEqual(await release(github), ['Left #7 in "working": its claim isn\'t on its timeline.']);
    assert.deepEqual(
      [7, 8, 9].map((n) => github.labelsOf(n)),
      [["qa: working"], ["platform: working"], ["qa: working", "architect: to do"]],
    );
  });

  it("releases nothing, and reads no runs, when no issue is in working", async () => {
    const github = new FakeGitHub().addIssue({ number: 7, labels: ["qa: to do"] });
    assert.deepEqual(await release(github), []);
  });
});

describe("claimedAt", () => {
  const at = (second: number) => `2026-01-01T00:00:0${second}Z`;
  const event = (kind: "labeled" | "unlabeled" | "commented", label: string | undefined, second: number) => ({
    kind,
    label,
    actor: "a",
    at: at(second),
  });

  it("takes the label's last addition, not its first", () =>
    assert.equal(
      claimedAt(
        [event("labeled", "qa: working", 1), event("unlabeled", "qa: working", 2), event("labeled", "qa: working", 3)],
        "qa: working",
      ),
      at(3),
    ));

  it("is undefined when the label's last event removed it, or it was never added", () => {
    assert.equal(
      claimedAt([event("labeled", "qa: working", 1), event("unlabeled", "qa: working", 2)], "qa: working"),
      undefined,
    );
    assert.equal(
      claimedAt([event("commented", undefined, 1), event("labeled", "qa: to do", 2)], "qa: working"),
      undefined,
    );
  });
});
