import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BOT, OWNER } from "../support/engine.ts";
import { FakeGitHub } from "../support/fake-github.ts";
import { APPROVALS, addReadyPr, prRun, prUrl, runInbox } from "../support/owner-inbox.ts";

const APPROVE = `- Approve #9: PR 9 ${prUrl(9)}`;
const NOTHING = "Nothing waits on you.";

describe("owner-inbox: pull requests", () => {
  it("AC-6: lists a green PR that every reviewer approved", async () => {
    const { code, lines } = await runInbox(addReadyPr(new FakeGitHub()));
    assert.deepEqual([code, lines], [0, [APPROVE]]);
  });

  const withRuns = (...runs: ReturnType<typeof prRun>[]) => {
    const github = addReadyPr(new FakeGitHub());
    github.workflowRuns.splice(0, github.workflowRuns.length, ...runs);
    return github;
  };
  const notReady: [string, FakeGitHub][] = [
    ["a draft", addReadyPr(new FakeGitHub(), { draft: true })],
    ["an approval missing", addReadyPr(new FakeGitHub(), { labels: APPROVALS.slice(1) })],
    ["changes requested", addReadyPr(new FakeGitHub(), { labels: [...APPROVALS, "review: changes requested"] })],
    ["CI failed", withRuns(prRun(1, { conclusion: "failure" }))],
    ["CI cancelled", withRuns(prRun(1, { conclusion: "cancelled" }))],
    ["CI still running", withRuns(prRun(1, { status: "in_progress", conclusion: null }))],
    ["no CI run", withRuns()],
    ["CI green only on an earlier commit", withRuns(prRun(1, { headSha: "b".repeat(40) }))],
    ["a newer failed run", withRuns(prRun(1), prRun(2, { conclusion: "failure" }))],
    ["a newer unfinished run", withRuns(prRun(1), prRun(2, { status: "queued", conclusion: null }))],
    ["only another workflow green", withRuns(prRun(1, { workflow: "lint.yml" }))],
    ["only a push run green", withRuns(prRun(1, { event: "push" }))],
  ];
  for (const [what, github] of notReady) {
    it(`AC-7: doesn't list a PR with ${what}`, async () => {
      assert.deepEqual((await runInbox(github)).lines, [NOTHING]);
    });
  }

  it("AC-7: lists a PR whose failed run was followed by a green one", async () => {
    const github = withRuns(prRun(2), prRun(1, { conclusion: "failure" }));
    assert.deepEqual((await runInbox(github)).lines, [APPROVE]);
  });

  it("AC-8: needs the designer only for a PR that changes design paths", async () => {
    const lines = async (fields: { labels?: string[]; files: string[] }) =>
      (await runInbox(addReadyPr(new FakeGitHub(), fields), { config: "app" })).lines;
    assert.deepEqual(await lines({ files: ["lib/ui/x"] }), [NOTHING]);
    const labels = [...APPROVALS, "review: designer approved"];
    assert.deepEqual(await lines({ files: ["lib/ui/x"], labels }), [APPROVE]);
    assert.deepEqual(await lines({ files: ["lib/data/x"] }), [APPROVE]);
  });

  const SKIP = "review: skip";
  const skipped = (labels: string[], ...events: ["labeled" | "unlabeled", string][]) => {
    const github = addReadyPr(new FakeGitHub(), { labels });
    for (const [kind, actor] of events) github.record(9, { kind, actor, label: SKIP });
    return github;
  };
  const SECURE = "review: security approved";
  it("AC-9: needs only the security approval when the owner skipped the review of an agent's PR", async () => {
    assert.deepEqual((await runInbox(skipped([SKIP, SECURE], ["labeled", OWNER]))).lines, [APPROVE]);
    const labels = [SKIP, SECURE, "review: changes requested"];
    assert.deepEqual((await runInbox(skipped(labels, ["labeled", OWNER]))).lines, [APPROVE]);
    assert.deepEqual((await runInbox(skipped([SKIP], ["labeled", OWNER]))).lines, [NOTHING]);
  });

  it("AC-9: ignores a skip that an agent added", async () => {
    assert.deepEqual((await runInbox(skipped([SKIP], ["labeled", BOT]))).lines, [NOTHING]);
    const readded = skipped([SKIP], ["labeled", OWNER], ["unlabeled", OWNER], ["labeled", BOT]);
    assert.deepEqual((await runInbox(readded)).lines, [NOTHING]);
  });

  it("AC-10: says to merge the owner's own PR, which they can't approve", async () => {
    const github = addReadyPr(new FakeGitHub(), { author: OWNER });
    assert.deepEqual((await runInbox(github)).lines, [`- Merge #9: PR 9 ${prUrl(9)}`]);
  });

  it("says to resolve the conflicts first, or to wait for the builder on an agent's PR", async () => {
    const conflicting = (author: string) => addReadyPr(new FakeGitHub(), { author, mergeable: "CONFLICTING" });
    const todo = async (author: string) => (await runInbox(conflicting(author))).lines;
    assert.deepEqual(await todo(OWNER), [`- Resolve the conflicts in #9, then merge it: PR 9 ${prUrl(9)}`]);
    assert.deepEqual(await todo("stranger"), [`- Resolve the conflicts in #9, then approve it: PR 9 ${prUrl(9)}`]);
    assert.deepEqual(await todo(BOT), [`- Approve #9 once its builder has fixed the conflicts: PR 9 ${prUrl(9)}`]);
  });

  it("AC-11: finds a fork's run even if its branch is named like this repo's default branch", async () => {
    const github = new FakeGitHub().addPr({ number: 9, fromFork: true, headRef: "main", labels: [SKIP, SECURE] });
    github.record(9, { kind: "labeled", actor: OWNER, label: SKIP });
    github.workflowRuns.push(prRun(1, { headBranch: "main", fromFork: true }));
    github.commitDates.set("main", "2026-02-20T00:00:00Z");
    const { code, lines } = await runInbox(github);
    assert.deepEqual([code, lines], [0, [APPROVE]]);
  });

  const waiting = [...APPROVALS, "review: asking owner"];
  const question = "**[QA] Needs human:** Ship it?";
  const states: [string, FakeGitHub][] = [
    ["green and approved", addReadyPr(new FakeGitHub(), { labels: waiting })],
    ["a draft", addReadyPr(new FakeGitHub(), { labels: waiting, draft: true })],
    ["red", new FakeGitHub().addPr({ number: 9, labels: waiting })],
  ];
  for (const [what, github] of states) {
    it(`AC-12: lists only the question of a PR that is ${what}`, async () => {
      github.record(9, { kind: "commented", actor: BOT, body: question });
      assert.deepEqual((await runInbox(github)).lines, [`- Answer #9: PR 9 ${prUrl(9)}`, `    > ${question}`]);
    });
  }

  it("AC-12: still lists a PR whose only question is a stranger's", async () => {
    const github = addReadyPr(new FakeGitHub(), { labels: waiting });
    github.record(9, { kind: "commented", actor: "stranger", body: question });
    assert.deepEqual((await runInbox(github)).lines, [
      `- Answer #9 (found no question from the team, so read it there): PR 9 ${prUrl(9)}`,
    ]);
  });
});
