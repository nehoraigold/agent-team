import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AskAfterFailedFix } from "../../src/engine/ask-after-failed-fix.ts";
import { ClearConflictQuestions } from "../../src/engine/clear-conflict-questions.ts";
import { builderWaits, reviewRounds } from "../../src/engine/reviews.ts";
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

describe("ClearConflictQuestions", () => {
  /** PR 9 had two review rounds, then the engine asked about its conflict. */
  async function asked() {
    const github = conflicting({});
    for (let round = 0; round < 2; round++)
      github.record(9, { kind: "labeled", label: "review: changes requested", actor: BOT });
    const { team } = await ask(github);
    return { github, trust: team.catalog.trust };
  }
  async function clear(github: FakeGitHub, pr: Partial<PullRequestSummary> = { mergeable: "MERGEABLE" }) {
    github.prData.set(9, { ...github.prData.get(9)!, ...pr });
    const { context } = await engineFor("backend", github);
    await new ClearConflictQuestions(context).run();
    return github.labelsOf(9);
  }

  it("clears the question once the conflict is gone, and keeps the count of review rounds", async () => {
    const { github, trust } = await asked();
    assert.deepEqual(await clear(github), []);
    assert.equal(reviewRounds(github.eventsOf(9), trust), 2);
  });

  it("keeps it while the PR conflicts, or while GitHub doesn't know", async () => {
    for (const mergeable of ["CONFLICTING", "UNKNOWN"] as const)
      assert.deepEqual(await clear((await asked()).github, { mergeable }), [ASKING], mergeable);
  });

  it("keeps it if an agent or the round limit also asked, and the answer then resets the rounds", async () => {
    for (const question of [
      { actor: BOT, body: "**[QA] Needs human:** Which one?" },
      { actor: "github-actions[bot]", body: "**[Automation] Needs human:** 5 review rounds" },
    ]) {
      const { github, trust } = await asked();
      github.record(9, { kind: "commented", ...question });
      assert.deepEqual(await clear(github), [ASKING], question.body);
      await github.issues.removeLabel(9, ASKING);
      assert.equal(reviewRounds(github.eventsOf(9), trust), 0);
    }
  });

  it("leaves a label with no question, and the owner's own PRs, alone", async () => {
    assert.deepEqual(await clear(new FakeGitHub().addPr({ number: 9, labels: [ASKING] })), [ASKING]);
    assert.deepEqual(await clear((await asked()).github, { mergeable: "MERGEABLE", author: OWNER }), [ASKING]);
  });
});
