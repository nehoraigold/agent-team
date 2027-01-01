import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { desiredLabels } from "../../src/labels/desired-labels.ts";
import { DIGEST_TITLE } from "../../src/protocol/protocol.ts";
import { StatusVocabulary } from "../../src/status/status-vocabulary.ts";
import { FakeGitHub } from "../support/fake-github.ts";
import { issueUrl, mainRun, runInbox, runUrl } from "../support/owner-inbox.ts";
import { teamFor } from "../support/team.ts";

const NOTHING = "Nothing waits on you.";
const withLabels = (...labels: string[]) => new FakeGitHub().addIssue({ number: 5, labels });
const item = (todo: string) => `- ${todo}: Issue 5 ${issueUrl(5)}`;

describe("owner-inbox: issues", () => {
  it("AC-13: lists platform work that's ready to start", async () => {
    assert.deepEqual((await runInbox(withLabels("platform: to do"))).lines, [item("Do the platform work on #5")]);
  });

  it("AC-13: lists no issue that waits on someone else", async () => {
    const roles = ["pm", "architect", "qa", "developer"];
    const states = ["to do", "working", "backlog", "blocked"];
    const others = roles.flatMap((role) => states.map((state) => `${role}: ${state}`));
    const github = new FakeGitHub().addIssue({ number: 99, labels: ["platform: to do"], open: false });
    const statuses = [...others, "platform: working", "platform: backlog", "platform: blocked", "in review"];
    statuses.forEach((status, index) => github.addIssue({ number: index + 1, labels: [status] }));
    assert.deepEqual((await runInbox(github)).lines, [NOTHING]);
  });

  const wrong: [string[], string][] = [
    [["bug", "enhancement", "qa: to do"], 'not in the protocol: "bug", "enhancement"'],
    [["P2"], "no status"],
    [[], "no status"],
    [["qa: to do", "in review"], '2 statuses: "qa: to do", "in review"'],
    [["designer: to do"], 'no status; not in the protocol: "designer: to do"'],
  ];
  for (const [labels, problems] of wrong) {
    it(`AC-15: lists an issue with ${JSON.stringify(labels)} once, naming every problem`, async () => {
      const { lines } = await runInbox(withLabels(...labels));
      assert.deepEqual(lines, [item(`Fix the labels on #5 (${problems})`)]);
    });
  }

  it("AC-16: accepts one status with every other label the protocol has", async () => {
    const team = await teamFor("backend");
    const vocabulary = new StatusVocabulary(team);
    const names = desiredLabels(team).map((label) => label.name);
    const others = names.filter((name) => !vocabulary.isStatusLabel(name));
    assert.deepEqual((await runInbox(withLabels("qa: to do", ...others))).lines, [NOTHING]);
  });

  it("AC-16: accepts the digest issue without a status", async () => {
    const github = new FakeGitHub().addIssue({ number: 5, title: DIGEST_TITLE });
    assert.deepEqual((await runInbox(github)).lines, [NOTHING]);
  });

  it("AC-17: lists an issue in every section it belongs to", async () => {
    const answer = item("Answer #5 (found no question from the team, so read it there)");
    assert.deepEqual((await runInbox(withLabels("qa: asking owner", "bug"))).lines, [
      answer,
      item('Fix the labels on #5 (not in the protocol: "bug")'),
    ]);
    assert.deepEqual((await runInbox(withLabels("on hold", "P2"))).lines, [NOTHING, item("#5 is on hold")]);
    assert.deepEqual((await runInbox(withLabels("qa: asking owner", "on hold"))).lines, [
      answer,
      item('Fix the labels on #5 (2 statuses: "qa: asking owner", "on hold")'),
      item("#5 is on hold"),
    ]);
  });
});

describe("owner-inbox: CI on main", () => {
  const LAST_COMMIT = "2026-01-15T00:00:00Z";
  const withRuns = (...runs: ReturnType<typeof mainRun>[]) => {
    const github = new FakeGitHub();
    github.commitDates.set("main", LAST_COMMIT);
    github.workflowRuns.push(...runs);
    return github;
  };

  for (const conclusion of ["failure", "cancelled", "timed_out"]) {
    it(`AC-14: lists a run that ended in ${conclusion}`, async () => {
      const { lines } = await runInbox(withRuns(mainRun(1, { conclusion })));
      assert.deepEqual(lines, [`- Fix main (its CI run ended in ${conclusion}): Run 1 ${runUrl(1)}`]);
    });
  }

  const fine: [string, FakeGitHub][] = [
    ["a green run", withRuns(mainRun(1, { conclusion: "success" }))],
    ["a run still going", withRuns(mainRun(1, { status: "in_progress", conclusion: null }))],
    ["no run", withRuns()],
    ["a failed run older than the latest commit", withRuns(mainRun(1, { createdAt: "2026-01-14T00:00:00Z" }))],
    ["a failed run on another branch", withRuns(mainRun(1, { headBranch: "feature" }))],
    ["a failed pull_request run", withRuns(mainRun(1, { event: "pull_request" }))],
    ["a failure followed by a green run", withRuns(mainRun(1), mainRun(2, { conclusion: "success" }))],
  ];
  for (const [what, github] of fine) {
    it(`AC-14: lists nothing for ${what}`, async () => {
      assert.deepEqual((await runInbox(github)).lines, [NOTHING]);
    });
  }
});
