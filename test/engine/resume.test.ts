import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RerunReviews } from "../../src/engine/rerun-reviews.ts";
import { reviewRounds } from "../../src/engine/reviews.ts";
import { Resume, type NewComment } from "../../src/engine/resume.ts";
import type { WorkflowRun } from "../../src/github/actions.ts";
import { FakeGitHub } from "../support/fake-github.ts";
import { BOT, ENGINE, OWNER, engineFor } from "../support/engine.ts";
import { REPLY_ON_17 } from "../support/owner-replies.ts";
import type { ConfigName } from "../support/team.ts";

const TRUST = { bot: BOT, engine: ENGINE, delegates: [] };

const DELEGATE_ID = 373415601;

async function reply(name: ConfigName, github: FakeGitHub, comment: Partial<NewComment> & { issue: number }) {
  const { context, io } = await engineFor(name, github);
  const full: NewComment = {
    isPullRequest: false,
    labels: github.labelsOf(comment.issue),
    body: "Go with A.",
    authorLogin: OWNER,
    authorId: 1,
    ...comment,
  };
  const reviews = new RerunReviews(context, "2026-01-01T00:00:00Z");
  const resumed = await new Resume(context, context.writerFor("resume"), reviews).run(full);
  return { resumed, lines: io.lines };
}

describe("Resume on an issue", () => {
  it("sends the owner's answer back to the role that asked", async () => {
    const github = new FakeGitHub().addIssue({ number: 2, labels: ["P1", "qa: asking owner"] });
    const { resumed } = await reply("backend", github, { issue: 2 });
    assert.equal(resumed, true);
    assert.deepEqual(github.labelsOf(2), ["P1", "qa: to do"]);
  });

  it("accepts the delegate's answer on an issue", async () => {
    const github = new FakeGitHub().addIssue({ number: 2, labels: ["qa: asking owner"] });
    assert.equal(
      (await reply("backend", github, { issue: 2, authorLogin: "nehoraigold-agent", authorId: DELEGATE_ID })).resumed,
      true,
    );
  });

  it("ignores anyone else, even with the delegate's login", async () => {
    const github = new FakeGitHub().addIssue({ number: 2, labels: ["qa: asking owner"] });
    const { resumed, lines } = await reply("backend", github, {
      issue: 2,
      authorLogin: "nehoraigold-agent",
      authorId: 5,
    });
    assert.equal(resumed, false);
    assert.deepEqual(lines, ["nehoraigold-agent isn't the owner."]);
    assert.deepEqual(github.labelsOf(2), ["qa: asking owner"]);
  });

  it("never reads a **[Role] comment as an answer", async () => {
    const github = new FakeGitHub().addIssue({ number: 2, labels: ["qa: asking owner"] });
    assert.equal((await reply("backend", github, { issue: 2, body: "**[Designer] Artifact** …" })).resumed, false);
    assert.deepEqual(github.labelsOf(2), ["qa: asking owner"]);
  });

  it("does nothing when no question waits", async () => {
    const github = new FakeGitHub().addIssue({ number: 2, labels: ["qa: working"] });
    assert.deepEqual(await reply("backend", github, { issue: 2 }), {
      resumed: false,
      lines: ["#2 has no question waiting."],
    });
  });

  it("signs off a design that the owner approved, and hands it to the architect", async () => {
    const github = new FakeGitHub().addIssue({
      number: 2,
      labels: ["designer: asking owner", "gate: design signed off"],
    });
    await reply("app", github, { issue: 2, body: "Approved" });
    assert.deepEqual(github.labelsOf(2), ["gate: design signed off", "architect: to do"]);
    const signOff = github.eventsOf(2).filter((event) => event.label === "gate: design signed off");
    assert.deepEqual(
      signOff.map((event) => event.kind),
      ["unlabeled", "labeled"],
    );
  });

  it("signs off with changes, and sends it back to the designer to apply them", async () => {
    const github = new FakeGitHub().addIssue({ number: 2, labels: ["designer: asking owner"] });
    await reply("app", github, { issue: 2, body: "Approved\nBut make it smaller." });
    assert.deepEqual(github.labelsOf(2), ["gate: design signed off with changes", "designer: to do"]);
  });

  it("replaces an earlier sign-off with changes with any later reply", async () => {
    const github = new FakeGitHub().addIssue({
      number: 2,
      labels: ["designer: asking owner", "gate: design signed off with changes"],
    });
    await reply("app", github, { issue: 2, body: "Actually, try a list." });
    assert.deepEqual(github.labelsOf(2), ["designer: to do"]);
  });

  it('signs off a flagged tech plan with changes when numbered answers follow "approved"', async () => {
    const github = new FakeGitHub().addIssue({ number: 2, labels: ["architect: asking owner"] });
    await reply("backend", github, { issue: 2, body: "Approved\n1. A\n2. B" });
    assert.deepEqual(github.labelsOf(2), ["gate: tech plan signed off with changes", "architect: to do"]);
  });

  it("AC-4: signs off a flagged tech plan in the backend, and hands it to QA", async () => {
    const github = new FakeGitHub().addIssue({ number: 2, labels: ["architect: asking owner"] });
    await reply("backend", github, { issue: 2, body: "approved" });
    assert.deepEqual(github.labelsOf(2), ["gate: tech plan signed off", "qa: to do"]);
  });

  it("AC-5: doesn't sign off on answers alone, nor on an approval that follows them", async () => {
    const github = new FakeGitHub().addIssue({ number: 2, labels: ["architect: asking owner"] });
    await reply("backend", github, { issue: 2, body: "1. A, 2. B" });
    assert.deepEqual(github.labelsOf(2), ["architect: to do"]);
    assert.deepEqual(await reply("backend", github, { issue: 2, body: "approved" }), {
      resumed: false,
      lines: ["#2 has no question waiting."],
    });
    assert.deepEqual(github.labelsOf(2), ["architect: to do"]);
  });

  it("AC-6: adds no gate label to numbered answers where the repo doesn't gate the tech plan", async () => {
    const github = new FakeGitHub().addIssue({ number: 2, labels: ["architect: asking owner"] });
    await reply("app", github, { issue: 2, body: "Approved\n1. A\n2. B" });
    assert.deepEqual(github.labelsOf(2), ["architect: to do"]);
  });

  it("treats the tech plan as ungated where the repo doesn't gate it", async () => {
    const github = new FakeGitHub().addIssue({ number: 2, labels: ["architect: asking owner"] });
    await reply("app", github, { issue: 2, body: "approved" });
    assert.deepEqual(github.labelsOf(2), ["architect: to do"]);
  });
});

describe("Resume on a reply that says approved without approving (#30)", () => {
  it("AC-2, AC-4: sends a rejected tech plan back unsigned, and signs it off once the owner approves", async () => {
    const github = new FakeGitHub().addIssue({
      number: 2,
      labels: ["architect: asking owner", "gate: tech plan signed off with changes"],
    });
    await reply("backend", github, { issue: 2, body: REPLY_ON_17 });
    assert.deepEqual(github.labelsOf(2), ["architect: to do"]);

    await github.issueLabels.replace(2, ["architect: asking owner"]);
    await reply("backend", github, { issue: 2, body: "Approved" });
    assert.deepEqual(github.labelsOf(2), ["gate: tech plan signed off", "qa: to do"]);
  });

  it("AC-3: sends a rejected design back unsigned", async () => {
    const github = new FakeGitHub().addIssue({ number: 2, labels: ["designer: asking owner"] });
    const body = "Drop the modal. Build it like the approved mockup on the other screen.";
    await reply("app", github, { issue: 2, body });
    assert.deepEqual(github.labelsOf(2), ["designer: to do"]);
  });
});

describe("Resume on a PR", () => {
  const reviewRun = (fields: Partial<WorkflowRun> = {}) => ({
    workflow: "agent-review.yml",
    id: 50,
    title: "Agent review",
    event: "pull_request",
    headBranch: "claude/9-work",
    headSha: "a".repeat(40),
    url: "https://github.com/owner/repo/actions/runs/1",
    fromFork: false,
    status: "completed",
    conclusion: "failure",
    attempt: 1,
    createdAt: "2026-02-01T00:00:00Z",
    ...fields,
  });
  const unfinished = { status: "in_progress", conclusion: null };

  it("clears the reviewers' question when the owner answers, without running the pipeline", async () => {
    const github = new FakeGitHub().addPr({ number: 9, labels: ["review: asking owner", "review: qa approved"] });
    const { resumed } = await reply("backend", github, { issue: 9, isPullRequest: true });
    assert.equal(resumed, false);
    assert.deepEqual(github.labelsOf(9), ["review: qa approved"]);
  });

  it("re-runs the waiting reviewers at once, even past the retry limit", async () => {
    const github = new FakeGitHub().addPr({ number: 9, labels: ["review: asking owner"] });
    github.workflowRuns.push(reviewRun({ id: 49 }), reviewRun({ attempt: 7 }));
    const { lines } = await reply("backend", github, { issue: 9, isPullRequest: true });
    assert.deepEqual(github.reruns, [50]);
    assert.deepEqual(lines, [
      "The owner answered on PR #9.",
      "PR #9: re-ran the reviewers that were waiting (agent-review.yml run 50).",
    ]);
  });

  it("re-runs only the answered PR's reviewers, not another PR's", async () => {
    const github = new FakeGitHub().addPr({ number: 9, labels: ["review: asking owner"] }).addPr({ number: 12 });
    github.workflowRuns.push(reviewRun({ id: 60, headBranch: "claude/12-work" }), reviewRun());
    await reply("backend", github, { issue: 9, isPullRequest: true });
    assert.deepEqual(github.reruns, [50]);
  });

  it("leaves a review that is still going to the sweep, and says so, even after an older failed run", async () => {
    const github = new FakeGitHub().addPr({ number: 9, labels: ["review: asking owner"] });
    github.workflowRuns.push(reviewRun({ id: 49 }), reviewRun(unfinished));
    const { lines } = await reply("backend", github, { issue: 9, isPullRequest: true });
    assert.deepEqual(github.reruns, []);
    assert.equal(
      lines[1],
      "PR #9: agent-review.yml run 50 is still going; if it fails, the next sweep retries it, within the retry limit.",
    );
  });

  it("says so when the review run is too old for GitHub to re-run (#60)", async () => {
    const github = new FakeGitHub().addPr({ number: 9, labels: ["review: asking owner"] });
    github.workflowRuns.push(reviewRun({ createdAt: "2025-12-31T23:59:59Z" }));
    const { lines } = await reply("backend", github, { issue: 9, isPullRequest: true });
    assert.deepEqual(github.reruns, []);
    assert.equal(
      lines[1],
      "PR #9: the reviewers run again with its next commit (run 50 is from 2025-12-31T23:59:59Z, " +
        "and GitHub re-runs nothing older than 30 days).",
    );
  });

  const requested = ["review: changes requested"];
  const moot: [string, WorkflowRun & { workflow: string }, string[], string][] = [
    ["a newer commit", reviewRun({ headSha: "old" }), [], "the PR has newer commits"],
    ["no failed run", reviewRun({ conclusion: "success" }), [], "no failed review run found"],
    ["a reviewer requested changes", reviewRun(), requested, "a reviewer requested changes"],
    ["changes requested while a review runs", reviewRun(unfinished), requested, "a reviewer requested changes"],
  ];
  for (const [what, run, labels, why] of moot)
    it(`re-runs nothing after ${what}, and says why`, async () => {
      const github = new FakeGitHub().addPr({ number: 9, labels: ["review: asking owner", ...labels] });
      github.workflowRuns.push(run);
      const { lines } = await reply("backend", github, { issue: 9, isPullRequest: true });
      assert.deepEqual(github.reruns, []);
      assert.equal(lines[1], `PR #9: the reviewers run again with its next commit (${why}).`);
    });

  const QUESTION = "**[Developer] Needs human:** Which one?";
  const LIMIT = "**[Automation] Needs human:** This PR reached the review round limit (3 of 3)";
  const waiting = () => {
    const github = new FakeGitHub().addPr({ number: 9, labels: ["review: asking owner", "review: changes requested"] });
    github.workflowRuns.push(reviewRun());
    return github;
  };
  const asked = (body: string, actor: string) => waiting().record(9, { kind: "commented", body, actor });
  const toBuilder = [{ workflow: "agent-fix-conflicts.yml", inputs: { pr: "9" } }];

  it("sends the builder back, and restarts the count, after its question or the round limit (#59, #61)", async () => {
    for (const github of [asked(QUESTION, BOT), asked(LIMIT, ENGINE)]) {
      const { resumed, lines } = await reply("backend", github, { issue: 9, isPullRequest: true, body: "drop 1" });
      assert.equal(resumed, false);
      assert.deepEqual([github.dispatched, github.reruns], [toBuilder, []]);
      assert.deepEqual(github.labelsOf(9), ["review: changes requested"]);
      assert.equal(reviewRounds(github.eventsOf(9), TRUST), 0);
      assert.equal(lines[1], "PR #9: sent the answer to its builder (agent-fix-conflicts.yml).");
    }
  });

  it("starts no builder for a reviewer's question, one already answered, or a header anyone else typed", async () => {
    const answered = asked(QUESTION, BOT)
      .record(9, { kind: "unlabeled", label: "review: asking owner" })
      .record(9, { kind: "commented", body: "**[QA] Needs human:** And this?", actor: BOT });
    for (const github of [
      answered,
      asked("**[QA] Needs human:** This?", BOT),
      asked(QUESTION, "stranger"),
      asked(LIMIT, BOT),
    ]) {
      await reply("backend", github, { issue: 9, isPullRequest: true });
      assert.deepEqual(github.dispatched, []);
    }
  });

  it("starts nothing on a PR that closed or merged with the question still on it", async () => {
    for (const state of ["CLOSED", "MERGED"] as const) {
      const github = asked(LIMIT, ENGINE).closePr(9, state);
      const { lines } = await reply("backend", github, { issue: 9, isPullRequest: true, labels: [] });
      assert.deepEqual([github.dispatched, github.reruns], [[], []]);
      assert.deepEqual(lines, ["PR #9 isn't open, so nobody waits for an answer."]);
    }
  });

  it("keeps the question on the PR if the builder can't be started, so a second try still finds it", async () => {
    const github = asked(LIMIT, ENGINE);
    github.actions.dispatch = () => Promise.reject(new Error("GitHub is down"));
    await assert.rejects(reply("backend", github, { issue: 9, isPullRequest: true }), /GitHub is down/);
    assert.ok(github.labelsOf(9).includes("review: asking owner"));
  });

  it("starts nothing for a stranger's comment or one with a header", async () => {
    const github = asked(QUESTION, BOT);
    await reply("backend", github, { issue: 9, isPullRequest: true, authorLogin: "stranger" });
    await reply("backend", github, { issue: 9, isPullRequest: true, body: "**[Platform] Note:** hi" });
    assert.deepEqual(github.dispatched, []);
    assert.ok(github.labelsOf(9).includes("review: asking owner"));
  });

  it("ignores the delegate on a PR", async () => {
    const github = new FakeGitHub().addPr({ number: 9, labels: ["review: asking owner"] });
    const { lines } = await reply("backend", github, {
      issue: 9,
      isPullRequest: true,
      authorLogin: "x",
      authorId: DELEGATE_ID,
    });
    assert.deepEqual(lines, ["On a PR, only the owner's reply counts."]);
    assert.deepEqual(github.labelsOf(9), ["review: asking owner"]);
  });
});
