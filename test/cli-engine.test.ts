import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FakeGitHub } from "./support/fake-github.ts";
import { OWNER } from "./support/engine.ts";
import { runEngine } from "./support/engine-cli.ts";
import { repoWithTamperedCheckout } from "./support/git-repo.ts";
import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const sweep = { name: "schedule", payload: {} };

describe("engine", () => {
  it("prints usage without a known command", async () => {
    for (const args of [[], ["nope"]]) {
      const { code, io } = await runEngine(args);
      assert.equal(code, 1);
      assert.match(io.errors[0]!, /^Usage: engine <command> \[args\]\. Commands: plan, agent-settings, claim/);
    }
  });

  it("prints a command's usage when its arguments are wrong", async () => {
    const { code, io } = await runEngine(["claim"]);
    assert.equal(code, 1);
    assert.deepEqual(io.errors, ["Usage: engine claim <stage>"]);
  });
});

describe("engine plan", () => {
  it("plans the pipeline from the event", async () => {
    const { code, io } = await runEngine(["plan", "pipeline"], { event: sweep });
    assert.equal(code, 0);
    assert.equal(JSON.parse(io.outputs.plan!).stages.length, 4);
    assert.match(io.lines[0]!, /^Plan: \{"stages":/);
  });

  it("plans a review from the PR's files", async () => {
    const github = new FakeGitHub().addPr({ number: 9, files: ["lib/ui/a"] });
    const { io } = await runEngine(["plan", "review"], {
      github,
      config: "app",
      event: { name: "pull_request", payload: { pull_request: { number: 9 } } },
    });
    assert.deepEqual(JSON.parse(io.outputs.plan!), {
      pr: "9",
      reviewers: [{ role: "designer" }, { role: "architect" }, { role: "qa-engineer" }],
    });
  });

  it("refuses a review plan without a PR", async () => {
    const { code, io } = await runEngine(["plan", "review"], { event: { name: "push", payload: {} } });
    assert.equal(code, 1);
    assert.deepEqual(io.errors, ["The PR number must be a positive whole number."]);
  });

  it("plans a routine and a conflict fix from the environment", async () => {
    const routine = await runEngine(["plan", "routine"], { env: { ROUTINE_ROLE: "architect", ROUTINE_TASK: "" } });
    assert.equal(JSON.parse(routine.io.outputs.plan!).task, "Do your weekly sweep of main.");
    const withoutTask = await runEngine(["plan", "routine"], { env: { ROUTINE_ROLE: "architect" } });
    assert.equal(JSON.parse(withoutTask.io.outputs.plan!).one_off, false);
    const fix = await runEngine(["plan", "fix-conflicts"], { env: { PR: "9" } });
    assert.equal(JSON.parse(fix.io.outputs.plan!).role, "developer");
  });

  it("plans nothing, without any config, for none", async () => {
    const { io } = await runEngine(["plan", "none"], { env: { AGENT_TEAM_CONFIG: "/missing.yml" } });
    assert.equal(io.outputs.plan, "{}");
  });

  it("refuses an unknown plan, and a missing environment variable", async () => {
    assert.deepEqual((await runEngine(["plan", "other"])).io.errors, ['Unknown plan "other".']);
    assert.deepEqual((await runEngine(["plan", "routine"])).io.errors, ["ROUTINE_ROLE must be set."]);
    assert.deepEqual((await runEngine(["plan", "pipeline"])).io.errors, ["GITHUB_EVENT_PATH must be set."]);
  });
});

describe("engine agent-settings", () => {
  it("outputs the role's settings, for a stage or a one-off task", async () => {
    const stage = await runEngine(["agent-settings", "qa-engineer"], { env: { STAGE: "test-plan" } });
    assert.match(JSON.parse(stage.io.outputs.settings!).task, /test plan/);
    const oneOff = await runEngine(["agent-settings", "qa-engineer"], { env: { ONE_OFF: "true", STAGE: "" } });
    assert.equal(JSON.parse(oneOff.io.outputs.settings!).max_turns, 200);
  });
});

describe("engine claim and finish", () => {
  it("claims the next issue, or the event's, and outputs its number", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 3, labels: ["qa: to do"] })
      .addIssue({ number: 4, labels: ["qa: to do"] });
    assert.equal(
      (await runEngine(["claim", "test-plan"], { github, env: { EVENT_ISSUE: "4" } })).io.outputs.number,
      "4",
    );
    assert.equal((await runEngine(["claim", "test-plan"], { github })).io.outputs.number, "3");
    assert.equal((await runEngine(["claim", "test-plan"], { github })).io.outputs.number, "");
  });

  it("refuses a stage the repo doesn't have, and a bad event issue", async () => {
    assert.deepEqual((await runEngine(["claim", "design"])).io.errors, [
      '"design" isn\'t an active stage in this repo.',
    ]);
    assert.deepEqual((await runEngine(["finish", "design", "3"])).io.errors, [
      '"design" isn\'t an active stage in this repo.',
    ]);
    assert.deepEqual((await runEngine(["claim", "test-plan"], { env: { EVENT_ISSUE: "x" } })).io.errors, [
      "EVENT_ISSUE must be a positive whole number.",
    ]);
  });

  it("exits 0 when the run finished and 1 when it didn't", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 3, labels: ["qa: to do"] })
      .addIssue({ number: 4, labels: ["qa: working"] });
    const env = {
      AGENT_OUTCOME: "success",
      GITHUB_SERVER_URL: "https://github.com",
      GITHUB_REPOSITORY: "o/r",
      GITHUB_RUN_ID: "5",
    };
    assert.equal((await runEngine(["finish", "test-plan", "3"], { github, env })).code, 0);
    const unfinished = await runEngine(["finish", "test-plan", "4"], { github, env });
    assert.equal(unfinished.code, 1);
    assert.match(github.commentsOn(4)[0]!, /\[Run\]\(https:\/\/github\.com\/o\/r\/actions\/runs\/5\)/);
  });

  const finishWorking = async (env: NodeJS.ProcessEnv) => {
    const github = new FakeGitHub().addIssue({ number: 2, labels: ["architect: working"] });
    const { code } = await runEngine(["finish", "tech-plan", "2"], { github, env });
    return { code, labels: github.labelsOf(2), comments: github.commentsOn(2), dispatched: github.dispatched.length };
  };
  const notCounted = { code: 1, labels: ["architect: to do"], comments: [], dispatched: 0 };

  it("AC-1.2: finish doesn't count or retry a failed agent step with an empty or unset conclusion", async () => {
    assert.deepEqual(await finishWorking({ AGENT_OUTCOME: "failure", AGENT_CONCLUSION: "" }), notCounted);
    assert.deepEqual(await finishWorking({ AGENT_OUTCOME: "failure" }), notCounted);
  });

  it("AC-1.5: finish doesn't count or retry a run whose agent step was skipped or has no outcome", async () => {
    assert.deepEqual(await finishWorking({ AGENT_OUTCOME: "skipped" }), notCounted);
    assert.deepEqual(await finishWorking({ AGENT_OUTCOME: "" }), notCounted);
  });

  it("AC-3.1, AC-3.4: finish counts a timeout, and a failure whose execution file has no result", async () => {
    const executionFile = join(await mkdtemp(join(tmpdir(), "run-")), "execution.json");
    await writeFile(executionFile, '[{"type":"system","subtype":"init"}]');
    for (const env of [{ AGENT_CONCLUSION: "failure" }, { AGENT_CONCLUSION: "", EXECUTION_FILE: executionFile }]) {
      const { comments, ...rest } = await finishWorking({ AGENT_OUTCOME: "failure", ...env });
      assert.deepEqual(rest, { code: 1, labels: ["architect: to do"], dispatched: 1 });
      assert.equal(comments.length, 1);
      assert.match(comments[0]!, /Unfinished run \(1 of 3\): it stopped before it finished, usually at the time limit/);
    }
  });
});

describe("engine instructions", () => {
  it("writes the trusted instructions, reading the repo's files from its default branch", async () => {
    const folder = join(await mkdtemp(join(tmpdir(), "trusted-")), "t");
    const { code, io } = await runEngine(["instructions", "architect", folder], {
      cwd: await repoWithTamperedCheckout(),
    });
    assert.equal(code, 0);
    assert.deepEqual(io.lines, ["Trusted instructions: role.md, WORKFLOW.md."]);
    assert.deepEqual((await readdir(folder)).sort(), ["WORKFLOW.md", "role.md"]);
  });
});

describe("engine PR steps", () => {
  it("start-review clears only this reviewer's approval", async () => {
    const github = new FakeGitHub().addPr({ number: 9, labels: ["review: qa approved", "review: architect approved"] });
    await runEngine(["start-review", "qa-engineer", "9"], { github });
    assert.deepEqual(github.labelsOf(9), ["review: architect approved"]);
  });

  it("check-paths exits 1 for a protected path", async () => {
    const github = new FakeGitHub().addPr({ number: 9, files: [".github/x"] }).addPr({ number: 10, files: ["a"] });
    const blocked = await runEngine(["check-paths", "developer", "9"], { github });
    assert.equal(blocked.code, 1);
    assert.match(blocked.io.errors[0]!, /^::error::PR #9 changes \.github\//);
    assert.equal((await runEngine(["check-paths", "developer", "10"], { github })).code, 0);
  });

  it("check-verdict passes when the agent didn't run, and otherwise needs a verdict", async () => {
    const github = new FakeGitHub()
      .addPr({ number: 9, labels: ["review: changes requested"] })
      .addPr({ number: 10 })
      .addPr({ number: 11, labels: ["review: qa approved"] });
    assert.equal((await runEngine(["check-verdict", "qa-engineer", "10"], { github })).code, 0);
    const env = { AGENT_CONCLUSION: "success" };
    assert.deepEqual((await runEngine(["check-verdict", "qa-engineer", "9"], { github, env })).io.lines, [
      "PR #9: the QA engineer requested changes.",
    ]);
    assert.deepEqual((await runEngine(["check-verdict", "qa-engineer", "11"], { github, env })).io.lines, [
      "PR #11: the QA engineer approved.",
    ]);
    const none = await runEngine(["check-verdict", "qa-engineer", "10"], { github, env });
    assert.equal(none.code, 1);
    assert.match(none.io.errors[0]!, /ended without approving PR #10/);
  });

  it("require-reviews fails until every reviewer finished and approved, except on the owner's PR", async () => {
    const github = new FakeGitHub()
      .addPr({ number: 9, labels: ["review: qa approved"] })
      .addPr({ number: 10, labels: ["review: qa approved", "review: architect approved"] })
      .addPr({ number: 11, author: OWNER })
      .addPr({ number: 12, draft: true });
    assert.match(
      (await runEngine(["require-reviews", "9", "failure"], { github })).io.errors[0]!,
      /A reviewer didn't finish/,
    );
    assert.match(
      (await runEngine(["require-reviews", "9", "success"], { github })).io.errors[0]!,
      /review: architect approved/,
    );
    assert.equal((await runEngine(["require-reviews", "10", "success"], { github })).code, 0);
    assert.equal((await runEngine(["require-reviews", "11", "success"], { github })).code, 0);
    assert.equal((await runEngine(["require-reviews", "11", "failure"], { github })).code, 1);
    // A draft, or a PR the owner labeled "review: skip", needs no reviewer.
    assert.equal((await runEngine(["require-reviews", "12", "skipped"], { github })).code, 0);
  });

  it("review-rounds outputs whether the builder may go again", async () => {
    const github = new FakeGitHub().addPr({ number: 9 });
    assert.equal((await runEngine(["review-rounds", "9", "false"], { github })).io.outputs.allowed, "true");
    assert.equal((await runEngine(["review-rounds", "9", "true"], { github })).io.outputs.allowed, "true");
  });
});

describe("engine housekeeping", () => {
  it("in a sweep, syncs labels, fixes statuses, routes the backlog, retries runs, and runs the pipeline after changes", async () => {
    const github = new FakeGitHub().addIssue({ number: 1 }).addIssue({ number: 2, labels: ["qa: backlog"] });
    const { code, io } = await runEngine(["housekeeping"], { github, event: sweep });
    assert.equal(code, 0);
    assert.ok(github.repoLabelList.length > 30);
    assert.deepEqual([github.labelsOf(1), github.labelsOf(2)], [["pm: to do"], ["qa: to do"]]);
    assert.deepEqual(github.dispatched, [{ workflow: "agent-pipeline.yml", inputs: {} }]);
    assert.match(io.lines[0]!, /^Created \d+, updated 0, unchanged 0\./);
  });

  it("fixes only a new issue's status, or routes only the issue sent to backlog", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 1 })
      .addIssue({ number: 2 })
      .addIssue({ number: 3, labels: ["qa: backlog"] });
    await runEngine(["housekeeping"], {
      github,
      event: { name: "issues", payload: { action: "opened", issue: { number: 2 } } },
    });
    assert.deepEqual([github.labelsOf(1), github.labelsOf(2)], [[], ["pm: to do"]]);
    await runEngine(["housekeeping"], {
      github,
      event: { name: "issues", payload: { action: "labeled", label: { name: "qa: backlog" }, issue: { number: 3 } } },
    });
    assert.deepEqual(github.labelsOf(3), ["qa: to do"]);
    assert.equal(github.repoLabelList.length, 0);
  });

  it("does nothing, and runs nothing, for an event it doesn't handle", async () => {
    const github = new FakeGitHub().addIssue({ number: 1 });
    await runEngine(["housekeeping"], { github, event: { name: "pull_request", payload: {} } });
    assert.deepEqual([github.labelsOf(1), github.dispatched], [[], []]);
  });
});

describe("engine find-conflicts, clear-status, dispatch-pipeline, resume", () => {
  it("find-conflicts starts fixes, knowing its own run", async () => {
    const github = new FakeGitHub().addPr({ number: 9, mergeable: "CONFLICTING" });
    await runEngine(["find-conflicts"], { github, env: { GITHUB_RUN_ID: "77" } });
    await runEngine(["find-conflicts"], { github });
    assert.equal(github.dispatched.length, 2);
  });

  it("clear-status removes a closed issue's status and keeps the rest", async () => {
    const github = new FakeGitHub().addIssue({ number: 3, labels: ["P1", "in review"], open: false });
    const closed = { name: "issues", payload: { action: "closed", issue: { number: 3, state: "closed" } } };
    assert.deepEqual((await runEngine(["clear-status"], { github, event: closed })).io.lines, [
      "#3 is closed: removed its status.",
    ]);
    assert.deepEqual(github.labelsOf(3), ["P1"]);
    assert.deepEqual((await runEngine(["clear-status"], { github, event: closed })).io.lines, ["#3 has no status."]);
    const reopened = { name: "issues", payload: { issue: { number: 3, state: "open" } } };
    assert.deepEqual((await runEngine(["clear-status"], { github, event: reopened })).io.lines, [
      "#3 is open, so its status stays.",
    ]);
    assert.equal((await runEngine(["clear-status"], { github, event: { name: "issues", payload: {} } })).code, 1);
  });

  it("dispatch-pipeline starts the pipeline", async () => {
    const { github, io } = await runEngine(["dispatch-pipeline"]);
    assert.deepEqual([github.dispatched.length, io.lines], [1, ["Started agent-pipeline.yml."]]);
  });

  it("resume moves the issue on and runs the pipeline only for an answer", async () => {
    const github = new FakeGitHub().addIssue({ number: 3, labels: ["qa: asking owner"] });
    const comment = (login: string, body: string | null, pull_request?: object) => ({
      name: "issue_comment",
      payload: {
        issue: { number: 3, labels: [{ name: "qa: asking owner" }], pull_request },
        comment: { body, user: { login, id: 1 } },
      },
    });
    await runEngine(["resume"], { github, event: comment("stranger", "do it") });
    await runEngine(["resume"], { github, event: comment(OWNER, null, {}) });
    assert.deepEqual(github.dispatched, []);
    await runEngine(["resume"], { github, event: comment(OWNER, "Use B") });
    assert.deepEqual([github.labelsOf(3), github.dispatched.length], [["qa: to do"], 1]);
  });
});
