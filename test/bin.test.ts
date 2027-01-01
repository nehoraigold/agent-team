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
