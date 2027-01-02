import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FindConflicts, reasonToSkip } from "../../src/engine/find-conflicts.ts";
import { judgeFailedRuns } from "../../src/engine/failed-runs.ts";
import { RetryFailedRuns } from "../../src/engine/retry-failed-runs.ts";
import type { WorkflowRun } from "../../src/github/actions.ts";
import type { PullRequestSummary } from "../../src/github/pull-requests.ts";
import { FakeGitHub } from "../support/fake-github.ts";
import { OWNER, engineFor } from "../support/engine.ts";

const run = (fields: Partial<WorkflowRun>): WorkflowRun => ({
  id: 1,
  title: "t",
  url: "https://github.com/o/r/actions/runs/1",
  event: "pull_request",
  headBranch: "claude/1-x",
  headSha: "s1",
  fromFork: false,
  status: "completed",
  conclusion: "failure",
  attempt: 1,
  createdAt: "2026-02-01T00:00:00Z",
  ...fields,
});
const pr = (fields: Partial<PullRequestSummary>): PullRequestSummary => ({
  number: 9,
  title: "t",
  url: "https://github.com/o/r/pull/9",
  author: "claude[bot]",
  draft: false,
  fromFork: false,
  headRef: "claude/1-x",
  baseRef: "main",
  headSha: "s1",
  labels: [],
  mergeable: "MERGEABLE",
  closes: [],
  ...fields,
});

describe("FindConflicts", () => {
  it("starts one fix for each conflicting agent PR, asking again while GitHub doesn't know", async () => {
    const github = new FakeGitHub()
      .addPr({ number: 9, mergeable: "CONFLICTING" })
      .addPr({ number: 10, mergeable: "UNKNOWN" })
      .addPr({ number: 11 })
      .addPr({ number: 12, author: OWNER, mergeable: "CONFLICTING" })
      .addPr({ number: 13, mergeable: "UNKNOWN" });
    github.mergeableAnswers.set(10, ["UNKNOWN", "CONFLICTING"]);
    const { context, io } = await engineFor("backend", github);
    const waits: number[] = [];
    const started = await new FindConflicts(context, async (ms) => void waits.push(ms)).run(
      "main",
      0,
      "2026-01-01T00:00:00Z",
    );
    assert.equal(started, 2);
    assert.deepEqual(github.dispatched, [
      { workflow: "agent-fix-conflicts.yml", inputs: { pr: "9" } },
      { workflow: "agent-fix-conflicts.yml", inputs: { pr: "10" } },
    ]);
    assert.equal(waits.length, 2 + 5);
    assert.ok(io.lines.includes("PR #11: MERGEABLE.") && io.lines.includes("PR #13: UNKNOWN."));
  });

  it("skips a PR whose fix is running, or already ran against this version of the branch", async () => {
    const github = new FakeGitHub().addPr({ number: 9, mergeable: "CONFLICTING" });
    github.commitDates.set("main", "2026-02-01T00:00:00Z");
    github.workflowRuns.push({
      ...run({
        id: 5,
        title: "Agent fix conflicts: PR #9",
        event: "workflow_dispatch",
        createdAt: "2026-02-02T00:00:00Z",
      }),
      workflow: "agent-fix-conflicts.yml",
    });
    const { context, io } = await engineFor("backend", github);
    assert.equal(await new FindConflicts(context, async () => {}).run("main", 0, "2026-01-01T00:00:00Z"), 0);
    assert.deepEqual(io.lines, ["PR #9: conflicts, but a fix already ran against this version."]);
  });
});

describe("reasonToSkip", () => {
  const fix = (fields: Partial<WorkflowRun>) => run({ title: "Agent fix conflicts: PR #9", ...fields });

  it("skips while another fix runs, but not for this run itself", () => {
    assert.match(reasonToSkip([fix({ id: 5, status: "in_progress" })], 9, "z", 1)!, /already running/);
    assert.equal(reasonToSkip([fix({ id: 5, status: "in_progress", createdAt: "a" })], 9, "b", 5), undefined);
  });

  it("ignores fixes for other PRs and fixes older than the branch's last change", () => {
    assert.equal(reasonToSkip([run({ title: "Agent fix conflicts: PR #19", status: "queued" })], 9, "z", 0), undefined);
    assert.equal(reasonToSkip([fix({ createdAt: "2026-01-01" })], 9, "2026-02-01", 0), undefined);
  });
});

describe("judgeFailedRuns", () => {
  const judge = (runs: WorkflowRun[], prs: PullRequestSummary[], kind: "review" | "feedback" | "conflict") =>
    judgeFailedRuns(runs, prs, kind, 3).map((judged) => `${judged.run.id} ${judged.pr ?? "-"} ${judged.verdict}`);

  it("retries the newest failed run of each PR while its work is still needed", () =>
    assert.deepEqual(
      judge(
        [run({ id: 1 }), run({ id: 2, conclusion: "success" }), run({ id: 3, headBranch: "claude/2-y" })],
        [pr({}), pr({ number: 10, headRef: "claude/2-y" })],
        "review",
      ),
      ["1 9 a newer run replaced it", "3 10 retry"],
    ));

  it("ignores skipped runs when finding the newest", () =>
    assert.deepEqual(judge([run({ id: 1 }), run({ id: 2, conclusion: "skipped" })], [pr({})], "review"), [
      "1 9 retry",
    ]));

  it("says why it skips each run", () => {
    assert.deepEqual(judge([run({ headBranch: "gone" })], [pr({})], "review"), ["1 - no open PR found for it"]);
    assert.deepEqual(judge([run({ fromFork: true })], [pr({})], "review"), ["1 - no open PR found for it"]);
    assert.deepEqual(judge([run({})], [pr({ fromFork: true })], "review"), ["1 - no open PR found for it"]);
    assert.deepEqual(judge([run({ attempt: 4 })], [pr({})], "review"), ["1 9 it reached the limit of 3 retries"]);
    assert.deepEqual(judge([run({ headSha: "old" })], [pr({})], "review"), ["1 9 the PR has newer commits"]);
    assert.deepEqual(judge([run({})], [pr({ labels: ["review: changes requested"] })], "review"), [
      "1 9 a reviewer requested changes",
    ]);
    assert.deepEqual(judge([run({})], [pr({})], "feedback"), ['1 9 the PR no longer has "review: changes requested"']);
    assert.deepEqual(judge([run({})], [pr({ labels: ["review: asking owner"] })], "review"), [
      '1 9 the PR waits for the owner ("review: asking owner")',
    ]);
  });

  it("reads a conflict fix's PR from its title, and retries it while the PR still conflicts", () => {
    const fix = run({ title: "Agent fix conflicts: PR #9", event: "workflow_dispatch", headBranch: "main" });
    assert.deepEqual(judge([fix], [pr({ mergeable: "CONFLICTING", labels: ["review: asking owner"] })], "conflict"), [
      "1 9 retry",
    ]);
    assert.deepEqual(judge([fix], [pr({})], "conflict"), ["1 9 the PR isn't reported as conflicting (MERGEABLE)"]);
    const sentBack = (labels: string[]) => judge([fix], [pr({ labels })], "conflict");
    assert.deepEqual(sentBack(["review: changes requested"]), ["1 9 retry"], "it carried the owner's answer (#59)");
    assert.deepEqual(sentBack(["review: changes requested", "review: asking owner"]), [
      "1 9 the PR isn't reported as conflicting (MERGEABLE)",
    ]);
    assert.deepEqual(judge([run({ title: "odd" })], [pr({})], "conflict"), ["1 - no open PR found for it"]);
  });

  it("retries feedback while changes are still requested", () =>
    assert.deepEqual(judge([run({})], [pr({ labels: ["review: changes requested"] })], "feedback"), ["1 9 retry"]));

  it("treats a fork's PR as a reason of its own when the run matched it", () => {
    const fork = pr({ fromFork: true });
    const judged = judgeFailedRuns([run({ title: "Agent fix conflicts: PR #9" })], [fork], "conflict", 3);
    assert.equal(judged[0]!.verdict, "the PR comes from a fork");
  });
});

describe("RetryFailedRuns", () => {
  it("re-runs what the rules allow, across reviews, feedback and conflict fixes, and logs the rest", async () => {
    const github = new FakeGitHub().addPr({
      number: 9,
      headRef: "claude/1-x",
      baseRef: "main",
      headSha: "s1",
      labels: ["review: changes requested"],
    });
    const add = (workflow: string, fields: Partial<WorkflowRun>) =>
      github.workflowRuns.push({ ...run(fields), workflow });
    add("agent-review.yml", { id: 1 });
    add("agent-pipeline.yml", { id: 2, event: "pull_request_review" });
    add("agent-fix-conflicts.yml", { id: 3, event: "workflow_dispatch", title: "Agent fix conflicts: PR #9" });
    add("agent-review.yml", { id: 4, createdAt: "2025-01-01T00:00:00Z" });
    add("agent-review.yml", { id: 5, headBranch: "gone" });
    const { context, io } = await engineFor("backend", github);
    assert.equal(await new RetryFailedRuns(context).run("2026-01-01T00:00:00Z"), 2);
    assert.deepEqual(github.reruns, [2, 3]);
    assert.deepEqual(io.lines, [
      "Skipped agent-review.yml run 1 (PR 9): a reviewer requested changes.",
      "Skipped agent-review.yml run 5 (PR -): no open PR found for it.",
      "Re-ran the failed jobs of agent-pipeline.yml run 2 (PR 9).",
      "Re-ran the failed jobs of agent-fix-conflicts.yml run 3 (PR 9).",
    ]);
  });
});
