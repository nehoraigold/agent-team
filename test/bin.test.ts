import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import { fakeGhEnvironment } from "./support/fake-gh.ts";
import { desiredLabels } from "../src/labels/desired-labels.ts";
import { FIXTURES, ROOT, teamFor } from "./support/team.ts";

/** Runs a bin/ script as an agent would, and returns its exit code and output. */
async function run(script: string, args: string[], env: NodeJS.ProcessEnv) {
  try {
    const { stdout, stderr } = await promisify(execFile)(join(ROOT, "bin", script), args, { env });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failure = error as { code: number; stdout: string; stderr: string };
    return { code: failure.code, stdout: failure.stdout, stderr: failure.stderr };
  }
}

describe("bin/set-status, end to end against a fake gh", () => {
  it("hands an issue off and keeps its other labels", async () => {
    const { env, state } = await fakeGhEnvironment({ issues: { 7: ["P2", "pm: working"] } });
    const result = await run("set-status", ["7", "architect: to do"], {
      ...env,
      AGENT_TEAM_CONFIG: join(FIXTURES, "backend.yml"),
    });
    assert.deepEqual(result, { code: 0, stdout: '#7: "pm: working" → "architect: to do".\n', stderr: "" });
    assert.deepEqual((await state()).issues["7"], ["P2", "architect: to do"]);
  });

  it("exits 1 and leaves the issue alone when the move isn't allowed", async () => {
    const { env, state } = await fakeGhEnvironment({ issues: { 7: ["pm: working"] } });
    const result = await run("set-status", ["7", "developer: working"], {
      ...env,
      AGENT_TEAM_CONFIG: join(FIXTURES, "backend.yml"),
    });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /No rule allows a move from "pm: working" to "developer: working"/);
    assert.deepEqual((await state()).issues["7"], ["pm: working"]);
  });

  it("exits 1 when GitHub fails", async () => {
    const { env } = await fakeGhEnvironment();
    const result = await run("set-status", ["7", "pm: to do"], {
      ...env,
      FAKE_GH_FAIL: "1",
      AGENT_TEAM_CONFIG: join(FIXTURES, "backend.yml"),
    });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /HTTP 502: Bad Gateway/);
  });
});

describe("bin/enable-auto-merge, end to end against a fake gh", () => {
  const pullRequest = {
    number: 9,
    baseRefName: "main",
    author: null,
    labels: { nodes: [] },
    repository: { nameWithOwner: "o/r" },
    closingIssuesReferences: { nodes: [] },
  };
  const approval = { type: "pull_request", parameters: { required_approving_review_count: 1 } };
  const reviews = {
    type: "required_status_checks",
    parameters: { required_status_checks: [{ context: "review / require-reviews / run" }] },
  };

  it("turns on auto-merge where the base branch protects it", async () => {
    const { env, state } = await fakeGhEnvironment({ pullRequest, branchRules: [approval, reviews] });
    const result = await run("enable-auto-merge", ["9"], env);
    assert.deepEqual([result.code, result.stderr], [0, ""]);
    assert.equal((await state()).autoMerge, true);
  });

  it("exits 1 and leaves it off where the base branch doesn't", async () => {
    const { env, state } = await fakeGhEnvironment({ pullRequest, branchRules: [reviews] });
    const result = await run("enable-auto-merge", ["9"], env);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /^Auto-merge stays off for PR #9: no ruleset on `main` requires an approval\./);
    assert.equal((await state()).autoMerge, undefined);
  });
});

describe("bin/sync-labels, end to end against a fake gh", () => {
  it("creates every label, then finds nothing to change on a second run", async () => {
    const { env, state } = await fakeGhEnvironment();
    const withConfig = { ...env, AGENT_TEAM_CONFIG: join(FIXTURES, "app.yml") };
    const count = desiredLabels(await teamFor("app")).length;
    assert.match(
      (await run("sync-labels", [], withConfig)).stdout,
      new RegExp(`^Created ${count}, updated 0, unchanged 0\\.`),
    );
    assert.equal((await state()).labels.length, count);
    assert.equal((await run("sync-labels", [], withConfig)).stdout, `Created 0, updated 0, unchanged ${count}.\n`);
  });
});

describe("bin/engine, end to end", () => {
  it("prints usage and exits 1 without a command", async () => {
    const result = await run("engine", [], { ...process.env });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /^Usage: engine <command>/);
  });

  it("prints a step output when run outside Actions", async () => {
    const { GITHUB_OUTPUT: _, ...env } = process.env;
    assert.deepEqual(await run("engine", ["plan", "none"], env), {
      code: 0,
      stdout: "plan={}\nPlan: {}\n",
      stderr: "",
    });
  });

  it("starts the pipeline through gh, on the default branch the environment names", async () => {
    const { env, state } = await fakeGhEnvironment();
    const result = await run("engine", ["dispatch-pipeline"], { ...env, DEFAULT_BRANCH: "trunk" });
    assert.equal(result.code, 0);
    assert.deepEqual((await state()).dispatches, [{ ref: "trunk", inputs: {} }]);
  });

  it("runs with the Node that AGENT_TEAM_NODE names", async () => {
    const result = await run("engine", ["plan", "none"], { ...process.env, AGENT_TEAM_NODE: "/nonexistent/node" });
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /\/nonexistent\/node/);
  });
});

describe("bin/owner-inbox, end to end against a fake gh", () => {
  it("AC-25: prints usage and exits 1 without an owner", async () => {
    const result = await run("owner-inbox", [], { ...process.env });
    assert.deepEqual([result.code, result.stdout], [1, ""]);
    assert.match(result.stderr, /^Usage: owner-inbox /);
  });

  it("AC-25: exits 1 and prints no list when GitHub fails", async () => {
    const { env } = await fakeGhEnvironment();
    const withConfig = { ...env, FAKE_GH_FAIL: "1", AGENT_TEAM_CONFIG: join(FIXTURES, "backend.yml") };
    const result = await run("owner-inbox", ["owner"], withConfig);
    assert.deepEqual([result.code, result.stdout], [1, ""]);
    assert.match(result.stderr, /HTTP 502: Bad Gateway/);
  });
});

it("bin/release prints usage and exits 1 without a command", async () => {
  const result = await run("release", [], { ...process.env });
  assert.deepEqual([result.code, result.stdout], [1, ""]);
  assert.match(result.stderr, /^Usage: release /);
});

it("bin/replay-reviews says what it would run, and starts nothing", async () => {
  const result = await run("replay-reviews", [], { ...process.env });
  assert.equal(result.code, 0);
  assert.match(result.stdout, /^\d+ reviews: .*\nNothing ran\./);
});
