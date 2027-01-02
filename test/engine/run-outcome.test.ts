import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { LOST, readRunOutcome, stepOutcome, unfinishedReason, type RunOutcome } from "../../src/engine/run-outcome.ts";

const folder = await mkdtemp(join(tmpdir(), "run-"));
const file = async (name: string, text: string) => {
  await writeFile(join(folder, name), text);
  return join(folder, name);
};

describe("unfinishedReason", () => {
  it("counts a lost run, which the sweep finishes for", () =>
    assert.deepEqual(unfinishedReason(LOST), {
      kind: "stopped",
      reason: "its run ended without sending the issue back",
    }));

  const maxTurns = { subtype: "error_max_turns", isError: true };
  const cases: [RunOutcome, "failed" | "stopped", RegExp][] = [
    [{ step: "cancelled", started: true }, "failed", /^the run was cancelled$/],
    [{ step: "cancelled", started: false }, "failed", /^the run was cancelled$/],
    [{ step: "failure", started: true, result: maxTurns }, "stopped", /turn limit/],
    [{ step: "success", started: true, result: maxTurns }, "stopped", /turn limit/],
    [{ step: "success", started: true }, "stopped", /without a handoff/],
    [{ step: "success", started: false }, "stopped", /without a handoff/],
    [
      { step: "success", started: true, result: { subtype: "success", isError: false } },
      "stopped",
      /without a handoff/,
    ],
    [{ step: "failure", started: true }, "stopped", /time limit/],
    [
      { step: "failure", started: true, result: { subtype: "error_during_execution", isError: true } },
      "failed",
      /failed \(error_during_execution\)/,
    ],
  ];
  for (const [outcome, kind, reason] of cases) {
    it(`AC-3.5: ${JSON.stringify(outcome)} ${kind === "stopped" ? "counts" : "doesn't count"}`, () => {
      const unfinished = unfinishedReason(outcome);
      assert.ok(unfinished.kind === kind, `it's "${unfinished.kind}"`);
      assert.match(unfinished.reason, reason);
    });
  }

  it("AC-3.5: says Claude reported an error when the step failed on an error result with subtype success", () => {
    const unfinished = unfinishedReason({
      step: "failure",
      started: true,
      result: { subtype: "success", isError: true },
    });
    assert.ok(unfinished.kind === "failed");
    assert.match(unfinished.reason, /^Claude reported an error/);
    assert.match(unfinished.reason, /run log/);
    assert.match(unfinished.reason, /check .*CLAUDE_CODE_OAUTH_TOKEN/);
    assert.doesNotMatch(unfinished.reason, /failed \(success\)/);
  });

  it("AC-1.5: a skipped agent step never started", () => {
    for (const started of [true, false])
      assert.deepEqual(unfinishedReason({ step: "skipped", started }), { kind: "not started" });
  });

  it("AC-1.1: a failed agent step that didn't start Claude never started", () =>
    assert.deepEqual(unfinishedReason({ step: "failure", started: false }), { kind: "not started" }));
});

describe("readRunOutcome", () => {
  it("takes the last result message", async () => {
    const executionFile = await file(
      "two.json",
      JSON.stringify([
        { type: "result", subtype: "old" },
        { type: "assistant" },
        { type: "result", subtype: "error_max_turns", is_error: true },
      ]),
    );
    assert.deepEqual(await readRunOutcome({ outcome: "failure", executionFile }), {
      step: "failure",
      started: true,
      result: { subtype: "error_max_turns", isError: true },
    });
  });

  it("reads a result with no error flag as not an error", async () => {
    const executionFile = await file("ok.json", '[{"type":"result","subtype":"success"}]');
    const { result } = await readRunOutcome({ outcome: "success", conclusion: "success", executionFile });
    assert.deepEqual(result, { subtype: "success", isError: false });
  });

  it("AC-1.8: without a conclusion or any message, Claude never started", async () => {
    const files = [
      undefined,
      "",
      join(folder, "missing.json"),
      await file("empty.json", "[]"),
      await file("bad.json", "{"),
      await file("object.json", "{}"),
      await file("null.json", "null"),
    ];
    for (const conclusion of [undefined, ""]) {
      for (const executionFile of files) {
        const outcome = await readRunOutcome({ outcome: "failure", conclusion, executionFile });
        assert.deepEqual(outcome, { step: "failure", started: false, result: undefined }, executionFile);
      }
    }
  });

  it("doesn't throw on a message that isn't an object", async () => {
    const executionFile = await file("null-message.json", "[null]");
    assert.equal((await readRunOutcome({ outcome: "failure", executionFile })).result, undefined);
  });

  it("AC-3.1: a timeout sets the conclusion but writes no file, and still counts", async () => {
    const outcome = await readRunOutcome({ outcome: "failure", conclusion: "failure", executionFile: "" });
    assert.equal(outcome.started, true);
    assert.equal(unfinishedReason(outcome).kind, "stopped");
  });

  it("AC-3.3: a timeout that left a truncated execution file still counts", async () => {
    const executionFile = await file("truncated.json", '[{"type":"system","subtype":"init"},{"type":"assi');
    const outcome = await readRunOutcome({ outcome: "failure", conclusion: "failure", executionFile });
    assert.equal(unfinishedReason(outcome).kind, "stopped");
  });

  it("AC-3.4: a failure with messages but no result or conclusion counts", async () => {
    const executionFile = await file("init.json", '[{"type":"system","subtype":"init"}]');
    assert.deepEqual(unfinishedReason(await readRunOutcome({ outcome: "failure", executionFile })), {
      kind: "stopped",
      reason: "it stopped before it finished, usually at the time limit",
    });
  });

  it("AC-1.5: an empty outcome reads as skipped, so the agent never started", async () =>
    assert.deepEqual(unfinishedReason(await readRunOutcome({ outcome: "" })), { kind: "not started" }));
});

describe("stepOutcome", () => {
  it("keeps a known outcome", () => {
    for (const step of ["success", "failure", "cancelled", "skipped"]) assert.equal(stepOutcome(step), step);
  });

  it("treats anything else as skipped", () => {
    assert.equal(stepOutcome(""), "skipped");
    assert.equal(stepOutcome(undefined), "skipped");
    assert.equal(stepOutcome("weird"), "skipped");
  });
});
