import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AskAfterFailedFix } from "../../src/engine/ask-after-failed-fix.ts";
import { builderWaits } from "../../src/engine/reviews.ts";
import type { WorkflowRun } from "../../src/github/actions.ts";
import type { PullRequestSummary } from "../../src/github/pull-requests.ts";
import { BOT, OWNER, engineFor } from "../support/engine.ts";
import { FakeGitHub } from "../support/fake-github.ts";

const ASKING = "review: asking owner";
const URL = "https://github.com/owner/repo/actions/runs/5";

/** PR 9 conflicts. main changed when the fake's clock starts, and the fix ran after that. */
function conflicting(fix: Partial<WorkflowRun>, pr: Partial<PullRequestSummary> & { labels?: string[] } = {}) {
  const github = new FakeGitHub().addPr({ number: 9, mergeable: "CONFLICTING", ...pr });
  return withFix(github, fix);
}

function withFix(github: FakeGitHub, fix: Partial<WorkflowRun>) {
  github.workflowRuns.push({
    workflow: "agent-fix-conflicts.yml",
    id: 5,
    title: "Agent fix conflicts: PR #9",
    url: URL,
    event: "workflow_dispatch",
    headBranch: "main",
    headSha: "s",
    fromFork: false,
    status: "completed",
    conclusion: "failure",
    attempt: 4,
    createdAt: "2026-01-01T00:00:01Z",
    ...fix,
  });
  return github;
}

async function ask(github: FakeGitHub) {
  const { context, team } = await engineFor("backend", github);
  return { asked: await new AskAfterFailedFix(context).run("main", "2025-12-25T00:00:00Z"), team };
}

describe("AskAfterFailedFix", () => {
  it("asks on the PR after the last allowed retry failed, with the run and the choices", async () => {
    const github = conflicting({});
    assert.equal((await ask(github)).asked, 1);
    assert.deepEqual(github.labelsOf(9), [ASKING]);
    const [comment] = github.commentsOn(9);
    assert.match(comment!, /^\*\*\[Automation\] Needs human:\*\* This PR still conflicts with `main`/);
    assert.ok(comment!.includes(`[last run](${URL})`));
    const choices = [...comment!.matchAll(/^- \*\*(.+):\*\* /gm)].map((match) => match[1]);
    assert.deepEqual(choices, ["Let the builder try again", "Resolve it yourself", "Drop it"]);
  });

  it("asks at once after a fix that succeeded, or was cancelled, and left the conflict", async () => {
    for (const conclusion of ["success", "cancelled"])
      assert.equal((await ask(conflicting({ conclusion, attempt: 1 }))).asked, 1, conclusion);
  });

  it("makes the builder the one who waits, so the owner's reply sends it back", async () => {
    const github = conflicting({});
    const { team } = await ask(github);
    assert.ok(builderWaits(github.eventsOf(9), team));
  });

  const quiet: [string, () => FakeGitHub][] = [
    ["a fix is still running", () => conflicting({ status: "in_progress", conclusion: null })],
    ["an older fix is still running", () => withFix(conflicting({}), { id: 4, status: "queued", conclusion: null })],
    ["the failed fix has retries left", () => conflicting({ attempt: 3 })],
    ["the fix ran against an older version", () => conflicting({ createdAt: "2026-01-01T00:00:00Z" })],
    ["no fix ran", () => conflicting({ title: "Agent fix conflicts: PR #19" })],
    ["the only fix was skipped", () => conflicting({ conclusion: "skipped" })],
    ["a newer fix has retries left", () => withFix(conflicting({}), { id: 6, attempt: 1 })],
    ["nothing conflicts", () => conflicting({}, { mergeable: "MERGEABLE" })],
    ["GitHub doesn't know yet", () => conflicting({}, { mergeable: "UNKNOWN" })],
    ["the PR is the owner's", () => conflicting({}, { author: OWNER })],
    ["the PR already waits for the owner", () => conflicting({}, { labels: [ASKING] })],
  ];
  for (const [why, setUp] of quiet)
    it(`doesn't ask when ${why}`, async () => {
      const github = setUp();
      assert.equal((await ask(github)).asked, 0);
      assert.deepEqual(github.commentsOn(9), []);
    });

  it("asks once per version of the default branch, even after the owner answered", async () => {
    const github = conflicting({});
    await ask(github);
    github.labels.set(9, []);
    assert.equal((await ask(github)).asked, 0);
    github.commitDates.set("main", "2026-01-02T00:00:00Z");
    withFix(github, { id: 6, createdAt: "2026-01-02T00:00:01Z" });
    assert.equal((await ask(github)).asked, 1);
    assert.equal(github.commentsOn(9).length, 2);
  });

  it("isn't fooled by an agent's comment that looks like its own", async () => {
    const github = conflicting({});
    github.record(9, { kind: "commented", actor: BOT, body: "**[Automation] Needs human:** This PR still conflicts" });
    assert.equal((await ask(github)).asked, 1);
  });
});
