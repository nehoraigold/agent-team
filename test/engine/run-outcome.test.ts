import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { LOST, readRunResult, stepOutcome, unfinishedReason } from "../../src/engine/run-outcome.ts";

describe("unfinishedReason", () => {
  it("counts a lost run, which the sweep finishes for", () =>
    assert.deepEqual(unfinishedReason(LOST), { counts: true, reason: "its run ended without sending the issue back" }));

  const cases: [Parameters<typeof unfinishedReason>[0], boolean, RegExp][] = [
    [{ step: "cancelled" }, false, /cancelled/],
    [{ step: "skipped" }, false, /cancelled/],
    [{ step: "failure", result: { subtype: "error_max_turns", isError: true } }, true, /turn limit/],
    [{ step: "success", result: { subtype: "error_max_turns", isError: true } }, true, /turn limit/],
    [{ step: "success" }, true, /without a handoff/],
    [{ step: "success", result: { subtype: "success", isError: false } }, true, /without a handoff/],
    [{ step: "failure" }, true, /time limit/],
    [
      { step: "failure", result: { subtype: "error_during_execution", isError: true } },
      false,
      /failed \(error_during_execution\)/,
    ],
  ];
  for (const [outcome, counts, reason] of cases) {
    it(`${JSON.stringify(outcome)} ${counts ? "counts" : "doesn't count"}`, () => {
      const result = unfinishedReason(outcome);
      assert.equal(result.counts, counts);
      assert.match(result.reason, reason);
    });
  }

  it("says Claude reported an error when the step failed on an error result with subtype success", () => {
    const result = unfinishedReason({ step: "failure", result: { subtype: "success", isError: true } });
    assert.equal(result.counts, false);
    assert.match(result.reason, /^Claude reported an error/);
    assert.match(result.reason, /run log/);
    assert.match(result.reason, /check .*CLAUDE_CODE_OAUTH_TOKEN/);
    assert.doesNotMatch(result.reason, /failed \(success\)/);
  });
});

describe("readRunResult", async () => {
  const folder = await mkdtemp(join(tmpdir(), "run-"));
  const file = async (name: string, text: string) => {
    await writeFile(join(folder, name), text);
    return join(folder, name);
  };

  it("takes the last result message", async () => {
    const path = await file(
      "two.json",
      JSON.stringify([
        { type: "result", subtype: "old" },
        { type: "assistant" },
        { type: "result", subtype: "error_max_turns", is_error: true },
      ]),
    );
    assert.deepEqual(await readRunResult(path), { subtype: "error_max_turns", isError: true });
  });

  it("reads a result with no error flag as not an error", async () =>
    assert.deepEqual(await readRunResult(await file("ok.json", '[{"type":"result","subtype":"success"}]')), {
      subtype: "success",
      isError: false,
    }));

  it("is undefined with no result message, no file, unreadable JSON or no path", async () => {
    assert.equal(await readRunResult(await file("none.json", '[{"type":"assistant"}]')), undefined);
    assert.equal(await readRunResult(join(folder, "missing.json")), undefined);
    assert.equal(await readRunResult(await file("bad.json", "{")), undefined);
    assert.equal(await readRunResult(undefined), undefined);
    assert.equal(await readRunResult(""), undefined);
  });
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
