import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { WorkflowRun } from "../../src/github/actions.ts";
import { ReleaseStaleWork } from "../../src/engine/release-stale-work.ts";
import { UnfinishedRuns } from "../../src/engine/unfinished-runs.ts";
import { FakeGitHub } from "../support/fake-github.ts";
import { engineFor } from "../support/engine.ts";

const SELF = 100;
const SINCE = "2025-12-01T00:00:00Z";

/** A pipeline run. The fake timeline stamps events from 2026-01-01T00:00:01Z, one second apart. */
const pipelineRun = (fields: Partial<WorkflowRun>) => ({
  workflow: "agent-pipeline.yml",
  id: SELF,
  title: "Agent pipeline",
  event: "schedule",
  headBranch: "main",
  headSha: "s1",
  fromFork: false,
  status: "in_progress",
  conclusion: null,
  attempt: 1,
  createdAt: "2026-01-01T01:00:00Z",
  ...fields,
});

async function release(github: FakeGitHub) {
  const { context, io } = await engineFor("backend", github);
  const released = await new ReleaseStaleWork(context, new UnfinishedRuns(context)).run(SELF, SINCE);
  return { released, lines: io.lines };
}

/** An issue that a run claimed: its "working" label is on the timeline. */
function claimed(github: FakeGitHub, number: number, status: string): FakeGitHub {
  return github.addIssue({ number, labels: [status] }).record(number, { kind: "labeled", label: status });
}

describe("ReleaseStaleWork", () => {
  it("sends back an issue a finished run left in working, and counts it as unfinished", async () => {
    const github = claimed(new FakeGitHub(), 7, "qa: working");
    github.workflowRuns.push(pipelineRun({}), pipelineRun({ id: 90, status: "completed", conclusion: "failure" }));
    const { released } = await release(github);
    assert.equal(released, 1);
    assert.deepEqual(github.labelsOf(7), ["qa: to do"]);
    assert.match(
      github.commentsOn(7)[0]!,
      /^\*\*\[Automation\] Unfinished run \(1 of 3\): its run ended without finishing or giving it back\.\*\* Retrying now\.$/,
    );
    assert.equal(github.dispatched.length, 1);
  });

  it("leaves working issues alone while another pipeline run is still going", async () => {
    const github = claimed(new FakeGitHub(), 7, "qa: working");
    github.workflowRuns.push(pipelineRun({}), pipelineRun({ id: 101, event: "issues", status: "queued" }));
    const { released, lines } = await release(github);
    assert.deepEqual([released, github.labelsOf(7)], [0, ["qa: working"]]);
    assert.deepEqual(lines, ['Left "working" issues alone: pipeline run 101 is still going.']);
  });

  it("leaves working issues alone when it can't find its own run", async () => {
    const github = claimed(new FakeGitHub(), 7, "qa: working");
    const { released, lines } = await release(github);
    assert.deepEqual([released, lines], [0, ['Left "working" issues alone: this run isn\'t a pipeline run.']]);
  });

  it("leaves an issue claimed during this run, whose stage job may be working on it now", async () => {
    const github = claimed(new FakeGitHub(), 7, "qa: working");
    github.workflowRuns.push(pipelineRun({ createdAt: "2025-12-31T00:00:00Z" }));
    assert.equal((await release(github)).released, 0);
    assert.deepEqual(github.labelsOf(7), ["qa: working"]);
  });

  it("leaves an issue with no label event, two statuses, or the platform engineer's work", async () => {
    const github = new FakeGitHub().addIssue({ number: 7, labels: ["qa: working"] });
    claimed(github, 8, "platform: working");
    claimed(github, 9, "qa: working").addIssue({ number: 9, labels: ["qa: working", "architect: to do"] });
    github.workflowRuns.push(pipelineRun({}));
    assert.equal((await release(github)).released, 0);
    assert.deepEqual(
      [7, 8, 9].map((n) => github.labelsOf(n)),
      [["qa: working"], ["platform: working"], ["qa: working", "architect: to do"]],
    );
  });

  it("releases nothing when no issue is in working", async () => {
    const github = new FakeGitHub().addIssue({ number: 7, labels: ["qa: to do"] });
    assert.equal((await release(github)).released, 0);
  });
});
