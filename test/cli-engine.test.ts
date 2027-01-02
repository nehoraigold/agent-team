import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FakeGitHub } from "./support/fake-github.ts";
import { OWNER } from "./support/engine.ts";
import { runEngine } from "./support/engine-cli.ts";
import { repoBeingSetUp, repoWithTamperedCheckout } from "./support/git-repo.ts";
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
      reviewers: [{ role: "designer" }, { role: "architect" }, { role: "qa-engineer" }, { role: "security-engineer" }],
    });
  });

  // Otherwise an agent's label would leave only the security engineer to run, and the check would pass with it.
  it("plans every reviewer when an agent added review: skip, and only security when the owner did (#10)", async () => {
    const planned = async (actor: string) => {
      const github = new FakeGitHub().addPr({ number: 9, labels: ["review: skip"] });
      github.record(9, { kind: "labeled", label: "review: skip", actor });
      const event = { name: "pull_request", payload: { pull_request: { number: 9 } } };
      const { io } = await runEngine(["plan", "review"], { github, event });
      return JSON.parse(io.outputs.plan!).reviewers.map(({ role }: { role: string }) => role);
    };
    assert.deepEqual(await planned("claude[bot]"), ["architect", "qa-engineer", "security-engineer"]);
    assert.deepEqual(await planned(OWNER), ["security-engineer"]);
  });

  it("refuses a review plan without a PR", async () => {
    const { code, io } = await runEngine(["plan", "review"], { event: { name: "push", payload: {} } });
    assert.equal(code, 1);
    assert.deepEqual(io.errors, ["The PR number must be a positive whole number."]);
  });

  it("plans a routine and a conflict fix from the environment", async () => {
    const routine = await runEngine(["plan", "routine"], { env: { ROUTINE_ROLE: "architect", ROUTINE_TASK: "" } });
    assert.equal(
      JSON.parse(routine.io.outputs.plan!).task,
      "Do your weekly sweep of main. File at most 3 tech debt issues, not counting upgrades.",
    );
    const withoutTask = await runEngine(["plan", "routine"], { env: { ROUTINE_ROLE: "architect" } });
    assert.equal(JSON.parse(withoutTask.io.outputs.plan!).one_off, false);
    const fix = await runEngine(["plan", "fix-conflicts"], { env: { PR: "9" } });
    assert.equal(JSON.parse(fix.io.outputs.plan!).role, "developer");
  });

  it("plans nothing, without any config, for none", async () => {
    const { io } = await runEngine(["plan", "none"], { env: { AGENT_TEAM_CONFIG: "/missing.yml" } });
    assert.equal(io.outputs.plan, "{}");
  });

  it("plans engine commands for a workflow that runs no agent", async () => {
    assert.equal((await runEngine(["plan", "commands"])).io.outputs.plan, '{"commands":true}');
  });

  it("AC-1, AC-3: plans nothing while the default branch has no config, whatever the checkout has (#12)", async () => {
    const cwd = await repoBeingSetUp();
    const env = { AGENT_TEAM_CONFIG: "" };
    for (const kind of ["pipeline", "review", "routine", "fix-conflicts", "commands"]) {
      const { code, io } = await runEngine(["plan", kind], { cwd, env });
      assert.deepEqual([code, io.outputs.plan, io.errors], [0, "{}", []]);
      assert.equal(
        io.lines[0],
        "not set up yet: no .github/agent-team/config.yml on origin/main, so there's nothing to plan",
      );
    }
  });

  it("AC-2: still fails on an invalid config, any other failed read, and every other command (#12)", async () => {
    const env = { AGENT_TEAM_CONFIG: "" };
    const invalid = await runEngine(["plan", "commands"], { cwd: await repoWithTamperedCheckout("version: 9\n"), env });
    assert.deepEqual([invalid.code, invalid.io.outputs.plan], [1, undefined]);
    assert.match(invalid.io.errors[0]!, /version/);
    const noRepo = await runEngine(["plan", "commands"], { cwd: tmpdir(), env });
    assert.deepEqual([noRepo.code, noRepo.io.outputs.plan], [1, undefined]);
    const github = new FakeGitHub().addPr({ number: 9 });
    const check = await runEngine(["check-paths", "developer", "9"], { github, cwd: await repoBeingSetUp(), env });
    assert.deepEqual([check.code, check.io.errors], [1, ["origin/main has no .github/agent-team/config.yml."]]);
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
      assert.match(
        comments[0]!,
        /Unfinished run:\*\* \(1 of 3\) it stopped before it finished, usually at the time limit/,
      );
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
    assert.deepEqual(io.lines, ["Trusted instructions: role.md, WORKFLOW.md, team.yml."]);
    assert.deepEqual((await readdir(folder)).sort(), ["WORKFLOW.md", "role.md", "team.yml"]);
  });
});

/** A review of PR #9 that failed 19 days before the fake clock's now: past the sweep's 7 days, within GitHub's 30. */
const failedReview = (headSha: string) => ({
  workflow: "agent-review.yml",
  id: 50,
  title: "Agent review",
  url: "https://github.com/owner/repo/actions/runs/1",
  event: "pull_request",
  headBranch: "claude/9-work",
  headSha,
  fromFork: false,
  status: "completed",
  conclusion: "failure",
  attempt: 1,
  createdAt: "2026-02-10T00:00:00Z",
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
    assert.match(blocked.io.errors[0]!, /^::error::PR #9 changes protected paths \(\.github\/x\)/);
    assert.equal((await runEngine(["check-paths", "developer", "10"], { github })).code, 0);
  });

  it("finish runs the pipeline again only after a run that finished, while the stage has a ready issue (#88)", async () => {
    const after = async (setup: (github: FakeGitHub) => unknown, outcome = "success", stage = "test-plan") => {
      const github = new FakeGitHub().addIssue({ number: 3, labels: ["in review"] });
      setup(github);
      const env = { AGENT_OUTCOME: outcome, AGENT_CONCLUSION: outcome };
      await runEngine(["finish", stage, "3"], { github, env });
      return github.dispatched.length;
    };
    const ready = (github: FakeGitHub) => github.addIssue({ number: 4, labels: ["qa: to do"] });
    assert.equal(await after(ready), 1);
    assert.equal(await after(ready, "failure"), 0);
    assert.equal(await after(() => {}), 0);
    assert.equal(await after((github) => github.addIssue({ number: 4, labels: ["architect: to do"] })), 0);
    const waiting = (github: FakeGitHub) =>
      github
        .addIssue({ number: 4, labels: ["qa: to do"], body: "Depends on: #5" })
        .addIssue({ number: 5, labels: ["on hold"] });
    assert.equal(await after(waiting), 0);
    const noRoom = (github: FakeGitHub) => {
      github.addIssue({ number: 4, labels: ["qa: to do"] });
      for (const number of [5, 6, 7]) github.addIssue({ number, labels: ["qa: working"] });
    };
    assert.equal(await after(noRoom), 0);
    const atPrLimit = (github: FakeGitHub) => {
      github.addIssue({ number: 4, labels: ["developer: to do", "P0"] });
      for (let number = 20; number < 40; number++) github.addPr({ number });
    };
    assert.equal(await after(atPrLimit, "success", "develop"), 0);
  });

  it("check-paths exits 1 for a path only the repo's config protects", async () => {
    const github = new FakeGitHub().addPr({ number: 9, files: ["lib/data/migrations/1.sql"] });
    const blocked = await runEngine(["check-paths", "developer", "9"], { github, config: "app" });
    assert.equal(blocked.code, 1);
    assert.match(blocked.io.errors[0]!, /^::error::PR #9 changes protected paths \(lib\/data\/migrations\/1\.sql\)/);
  });

  it("require-token passes only when the entry point passed the token, and says how to set it", async () => {
    assert.equal((await runEngine(["require-token"], { env: { HAS_TOKEN: "true" } })).code, 0);
    for (const env of [{ HAS_TOKEN: "false" }, {}]) {
      const { code, io } = await runEngine(["require-token"], { env });
      assert.equal(code, 1);
      assert.deepEqual(io.errors, [
        "::error::The entry point didn't pass CLAUDE_CODE_OAUTH_TOKEN. Set it with: gh secret set CLAUDE_CODE_OAUTH_TOKEN",
      ]);
    }
    assert.deepEqual((await runEngine(["require-token", "extra"])).io.errors, ["Usage: engine require-token"]);
  });

  it("check-verdict passes only when the reviewer's structured output approves, whatever the labels say", async () => {
    const github = new FakeGitHub().addPr({ number: 9, labels: ["review: qa approved"] });
    const check = (env: Record<string, string>) => runEngine(["check-verdict", "qa-engineer", "9"], { github, env });
    const ran = { AGENT_CONCLUSION: "success" };
    const approved = await check({ ...ran, STRUCTURED_OUTPUT: '{"verdict":"approved"}' });
    assert.deepEqual([approved.code, approved.io.lines], [0, ["PR #9: the QA engineer approved."]]);
    const changes = await check({ ...ran, STRUCTURED_OUTPUT: '{"verdict":"changes requested"}' });
    assert.equal(changes.code, 1);
    assert.match(changes.io.lines[0]!, /verdict is "changes requested", so this job fails/);
    const none = await check(ran);
    assert.equal(none.code, 1);
    assert.match(none.io.errors[0]!, /ended without a verdict on PR #9/);
    const skipped = await check({});
    assert.equal(skipped.code, 1);
    assert.match(
      skipped.io.errors[0]!,
      /didn't run, so it didn't review PR #9\. The steps above say why\. The owner can add "review: skip"/,
    );
    const unskippable = await runEngine(["check-verdict", "security-engineer", "9"], { github });
    assert.equal(unskippable.code, 1);
    assert.match(unskippable.io.errors[0]!, /Fix the cause: on an agent's PR, "review: skip" doesn't skip this review/);
    assert.doesNotMatch(unskippable.io.errors[0]!, /The owner can add/);
  });

  it("require-reviews trusts the reviewer jobs' result and the owner's review: skip, never approval labels", async () => {
    const github = new FakeGitHub()
      .addPr({ number: 9, labels: ["review: qa approved", "review: architect approved"] })
      .addPr({ number: 10, labels: ["review: skip"] })
      .addPr({ number: 11, labels: ["review: skip"] })
      .addPr({ number: 13, labels: ["review: skip"], author: OWNER })
      .addPr({ number: 12, draft: true });
    github.record(10, { kind: "labeled", label: "review: skip", actor: "claude[bot]" });
    for (const pr of [11, 13]) github.record(pr, { kind: "labeled", label: "review: skip", actor: OWNER });
    const require = (pr: string, result: string, planned = "architect,qa-engineer,security-engineer") =>
      runEngine(["require-reviews", pr, result, planned], { github });
    const forged = await require("9", "failure");
    assert.equal(forged.code, 1);
    assert.match(forged.io.errors[0]!, /A reviewer didn't approve this commit/);
    assert.deepEqual((await require("9", "success")).io.lines, ["Every reviewer approved PR #9 at this commit."]);
    assert.equal((await require("10", "skipped", "")).code, 1);
    assert.equal((await require("11", "failure")).code, 1, "the security engineer still reviews an agent's PR (#10)");
    assert.equal((await require("11", "success", "security-engineer")).code, 0);
    assert.deepEqual((await require("13", "skipped", "")).io.lines, ["PR #13 needs no review."]);
    assert.equal((await require("12", "skipped", "")).code, 0);
  });

  it("require-reviews fails if the owner removed review: skip while only the security review ran (#133)", async () => {
    const github = new FakeGitHub().addPr({ number: 9 });
    github.record(9, { kind: "labeled", label: "review: skip", actor: OWNER });
    const require = () => runEngine(["require-reviews", "9", "success", "security-engineer"], { github });
    assert.equal((await require()).code, 0);
    github.record(9, { kind: "unlabeled", label: "review: skip", actor: OWNER });
    const { code, io } = await require();
    assert.deepEqual(
      [code, io.errors],
      [1, ["::error::This run didn't start every reviewer the PR needs: architect, QA engineer. Re-run all its jobs."]],
    );
  });

  it("rerun-reviews runs the waiting reviewers again only if the builder pushed nothing and settled it (#92)", async () => {
    const after = async (headSha: string, labels: string[] = []) => {
      const github = new FakeGitHub().addPr({ number: 9, headSha: "new", labels });
      github.workflowRuns.push(failedReview(headSha));
      assert.equal((await runEngine(["rerun-reviews", "9"], { github })).code, 0);
      return github.reruns;
    };
    assert.deepEqual(await after("new"), [50]);
    assert.deepEqual(await after("old"), []);
    assert.deepEqual(await after("new", ["review: changes requested"]), []);
    const closed = await runEngine(["rerun-reviews", "9"]);
    assert.deepEqual(closed.io.lines, ["PR #9 isn't open, so nobody reviews it again."]);
  });

  it("review-rounds outputs whether the builder may go again", async () => {
    const github = new FakeGitHub().addPr({ number: 9 });
    assert.equal((await runEngine(["review-rounds", "9", "false"], { github })).io.outputs.allowed, "true");
    assert.equal((await runEngine(["review-rounds", "9", "true"], { github })).io.outputs.allowed, "true");
  });
});

describe("engine housekeeping", () => {
  it("in a sweep, syncs labels, fixes statuses, sorts by dependencies, retries runs, and runs the pipeline after changes", async () => {
    const github = new FakeGitHub().addIssue({ number: 1 }).addIssue({ number: 2, labels: ["qa: backlog"] });
    const { code, io } = await runEngine(["housekeeping"], { github, event: sweep });
    assert.equal(code, 0);
    assert.ok(github.repoLabelList.length > 30);
    assert.deepEqual([github.labelsOf(1), github.labelsOf(2)], [["pm: to do"], ["qa: to do"]]);
    assert.deepEqual(github.dispatched, [{ workflow: "agent-pipeline.yml", inputs: {} }]);
    assert.match(io.lines[0]!, /^Created \d+, updated 0, unchanged 0\./);
  });

  it("in a sweep, runs the pipeline when only a closed dependency made an issue ready (#101)", async () => {
    const github = new FakeGitHub().addIssue({ number: 2, labels: ["qa: backlog"] });
    await runEngine(["housekeeping"], { github, event: sweep });
    assert.deepEqual([github.labelsOf(2), github.dispatched.length], [["qa: to do"], 1]);
  });

  it("fixes only a new issue's status", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 1 })
      .addIssue({ number: 2 })
      .addIssue({ number: 3, labels: ["qa: backlog"] });
    await runEngine(["housekeeping"], {
      github,
      event: { name: "issues", payload: { action: "opened", issue: { number: 2 } } },
    });
    assert.deepEqual([github.labelsOf(1), github.labelsOf(2)], [[], ["pm: to do"]]);
    assert.deepEqual(github.labelsOf(3), ["qa: backlog"]);
    assert.equal(github.repoLabelList.length, 0);
  });

  it("in a sweep, releases an issue a lost run left in working", async () => {
    const github = new FakeGitHub().addIssue({ number: 4, labels: ["qa: working"] });
    github.record(4, { kind: "labeled", label: "qa: working" });
    await runEngine(["housekeeping"], { github, event: sweep });
    assert.deepEqual(github.labelsOf(4), ["qa: to do"]);
    assert.match(
      github.commentsOn(4)[0]!,
      /Unfinished run:\*\* \(1 of 3\) its run ended without sending the issue back/,
    );
  });

  it("in a sweep, asks the owner about an issue whose PR closed without merging", async () => {
    const github = new FakeGitHub().addIssue({ number: 4, labels: ["in review"] }).addPr({ number: 9, closes: [4] });
    await runEngine(["housekeeping"], { github: github.closePr(9), event: sweep });
    assert.deepEqual(github.labelsOf(4), ["pm: asking owner"]);
    assert.deepEqual(github.dispatched, []);
  });

  it("in a sweep, asks the owner about a PR whose conflict fix gave up, once (#130)", async () => {
    const github = new FakeGitHub().addPr({ number: 9, mergeable: "CONFLICTING" });
    github.workflowRuns.push({
      ...failedReview("new"),
      workflow: "agent-fix-conflicts.yml",
      event: "workflow_dispatch",
      title: "Agent fix conflicts: PR #9",
      conclusion: "success",
      createdAt: new Date().toISOString(),
    });
    for (let sweeps = 0; sweeps < 2; sweeps++) await runEngine(["housekeeping"], { github, event: sweep });
    assert.deepEqual(github.labelsOf(9), ["review: asking owner"]);
    assert.equal(github.commentsOn(9).length, 1);
  });

  it("in a sweep, clears that question once the conflict is gone, then retries the PR's failed review (#130)", async () => {
    const github = new FakeGitHub().addPr({ number: 9, headSha: "new", labels: ["review: asking owner"] });
    github.record(9, { kind: "commented", body: "**[Automation] Needs human:** This PR still conflicts with `main`" });
    github.workflowRuns.push({ ...failedReview("new"), createdAt: new Date().toISOString() });
    await runEngine(["housekeeping"], { github, event: sweep });
    assert.deepEqual(github.labelsOf(9), []);
    assert.equal(github.reruns.length, 1);
  });

  it("does nothing, and runs nothing, for an event it doesn't handle", async () => {
    const github = new FakeGitHub().addIssue({ number: 1 });
    await runEngine(["housekeeping"], { github, event: { name: "pull_request", payload: {} } });
    assert.deepEqual([github.labelsOf(1), github.dispatched], [[], []]);
  });
});

describe("engine find-conflicts, issue-closed, dispatch-pipeline, resume", () => {
  it("find-conflicts starts fixes, knowing its own run", async () => {
    const github = new FakeGitHub().addPr({ number: 9, mergeable: "CONFLICTING" });
    await runEngine(["find-conflicts"], { github, env: { GITHUB_RUN_ID: "77" } });
    await runEngine(["find-conflicts"], { github });
    assert.equal(github.dispatched.length, 2);
  });

  it("issue-closed removes a closed issue's status and keeps the rest", async () => {
    const github = new FakeGitHub().addIssue({ number: 3, labels: ["P1", "in review"], open: false });
    const closed = { name: "issues", payload: { action: "closed", issue: { number: 3, state: "closed" } } };
    assert.deepEqual((await runEngine(["issue-closed"], { github, event: closed })).io.lines, [
      "#3 is closed: removed its status.",
    ]);
    assert.deepEqual(github.labelsOf(3), ["P1"]);
    assert.deepEqual((await runEngine(["issue-closed"], { github, event: closed })).io.lines, ["#3 has no status."]);
    const reopened = { name: "issues", payload: { issue: { number: 3, state: "open" } } };
    assert.deepEqual((await runEngine(["issue-closed"], { github, event: reopened })).io.lines, [
      "#3 is open, so its status stays.",
    ]);
    assert.equal((await runEngine(["issue-closed"], { github, event: { name: "issues", payload: {} } })).code, 1);
  });

  it("issue-closed runs the pipeline only when an issue in a queue waited for nothing else (#88)", async () => {
    const closed = { name: "issues", payload: { action: "closed", issue: { number: 3, state: "closed" } } };
    const close = async (labels: string[], body: string, listed = false) => {
      const github = new FakeGitHub()
        .addIssue({ number: 3, labels: ["in review"], open: listed })
        .addIssue({ number: 4, labels, body })
        .addIssue({ number: 5, labels: ["qa: to do"] })
        .addPr({ number: 9 });
      const { io } = await runEngine(["issue-closed"], { github, event: closed });
      return { dispatched: github.dispatched.length, last: io.lines.at(-1) };
    };
    const started = { dispatched: 1, last: "Nothing blocks #4 now: started agent-pipeline.yml." };
    assert.deepEqual(await close(["qa: backlog"], "Depends on: #3"), started);
    assert.deepEqual(await close(["qa: to do"], "Depends on: #2, #3"), started);
    assert.deepEqual(await close(["qa: backlog"], "Depends on: #3", true), started);
    for (const [label, body] of [
      ["qa: backlog", "Depends on: #3, #5"],
      ["qa: backlog", "Depends on: #3, #9"],
      ["qa: backlog", "Depends on: #5"],
      ["pm: to do", "Depends on: #3"], // Triage never waits on dependencies.
      ["on hold", "Depends on: #3"],
      ["qa: asking owner", "Depends on: #3"],
    ])
      assert.equal((await close([label!], body!)).dispatched, 0, `${label}, ${body}`);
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

  it("resume re-runs a PR's reviewers on the owner's answer, even after the sweep gave up on them (#60)", async () => {
    const labels = ["review: asking owner"];
    const github = new FakeGitHub().addPr({ number: 9, headSha: "new", labels });
    github.workflowRuns.push(failedReview("new"));
    const payload = {
      issue: { number: 9, labels: labels.map((name) => ({ name })), pull_request: {} },
      comment: { body: "Use B", user: { login: OWNER, id: 1 } },
    };
    await runEngine(["resume"], { github, event: { name: "issue_comment", payload } });
    assert.deepEqual(github.reruns, [50]);
  });
});
