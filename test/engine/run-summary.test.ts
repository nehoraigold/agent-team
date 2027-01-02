import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { ExecutionMessage } from "../../src/engine/execution-file.ts";
import { runSummary } from "../../src/engine/run-summary.ts";
import { runEngine } from "../support/engine-cli.ts";

const facts = { role: "developer", model: "opus", pin: "abc123", step: "success" };
const bash = (command: string) => ({ tool_name: "Bash", tool_input: { command } });
const ended = (fields: Partial<ExecutionMessage>): ExecutionMessage[] => [
  { type: "system", subtype: "init", model: "claude-opus-5" },
  { type: "result", subtype: "success", num_turns: 12, total_cost_usd: 1.234, permission_denials: [], ...fields },
];

describe("runSummary", () => {
  it("lists the role, model, pin, outcome, turns, cost and denials", () =>
    assert.equal(
      runSummary(facts, ended({})),
      "| Agent run | |\n|---|---|\n| Role | developer |\n| Model | claude-opus-5 |\n| agent-team | abc123 |\n" +
        "| Outcome | success (success) |\n| Turns | 12 |\n| Cost | $1.23 (estimate) |\n| Denied tool calls | 0 |\n",
    ));

  it("says which tools were denied and how often, showing at most a command's first two words", () => {
    const denied = [bash("npx tsx secret.ts"), { tool_name: "WebFetch" }, bash("npx tsx other --token=hunter2")];
    const summary = runSummary(facts, ended({ permission_denials: denied }));
    assert.match(summary, /\| Denied tool calls \| 3 \|\n\nDenied:\n\n- 2 × `Bash: npx tsx`\n- 1 × `WebFetch`\n$/);
    assert.doesNotMatch(summary, /secret|hunter2/);
  });

  it("says when Claude reported an error on a result that reads as a success", () =>
    assert.match(
      runSummary(facts, ended({ is_error: true })),
      /\| Outcome \| success \(success, Claude reported an error\) \|/,
    ));

  it("still summarizes a result with empty fields", () => {
    const empty = { num_turns: null, total_cost_usd: null, permission_denials: [null, { tool_input: null }] };
    const summary = runSummary(facts, ended(empty));
    assert.match(summary, /\| Turns \| unknown \|\n\| Cost \| unknown \|\n\| Denied tool calls \| 2 \|/);
    assert.match(runSummary(facts, ended({ permission_denials: null })), /\| Denied tool calls \| unknown \|/);
  });

  it("hides even the first words when they aren't plain names", () => {
    const denied = [bash("TOKEN=hunter2 curl x"), bash('"$(cat .env)" y'), bash("`x` |y|"), {}];
    const summary = runSummary(facts, ended({ permission_denials: denied }));
    assert.match(summary, /`Bash: … curl`/);
    assert.match(summary, /`Bash: … …`/);
    assert.match(summary, /1 × `…`/);
    assert.doesNotMatch(summary, /hunter2|\.env|TOKEN/);
  });
});

describe("engine summarize-run", () => {
  const summarize = async (file?: string) => {
    const env = { AGENT_OUTCOME: "failure", MODEL: "opus", TEAM_SHA: "abc123", EXECUTION_FILE: file };
    const { code, io } = await runEngine(["summarize-run", "developer"], { env });
    return { code, summary: io.summaries.join() };
  };

  it("summarizes a failed run from its execution file", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "run-")), "execution.json");
    await writeFile(file, JSON.stringify([...ended({ subtype: "error_max_turns" }), null]));
    const { code, summary } = await summarize(file);
    assert.equal(code, 0);
    assert.match(summary, /\| Outcome \| failure \(error_max_turns\) \|/);
  });

  it("reports a missing or unreadable file, and doesn't fail the job", async () => {
    for (const file of [undefined, "/missing.json", import.meta.filename]) {
      const { code, summary } = await summarize(file);
      assert.equal(code, 0);
      assert.match(summary, /\| Model \| opus \|[^]*\| Outcome \| failure \|\n\| Turns \| unknown \|/);
      assert.match(summary, /The run left no result to read, as after a timeout or a failed start\./);
    }
  });
});
