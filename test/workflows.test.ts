import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { parse } from "yaml";
import { ROOT } from "./support/team.ts";

// The guardrails every workflow in agent-team must keep (CONTRACT.md §7), checked statically on each file.
const FOLDER = join(ROOT, ".github", "workflows");
const files = (await readdir(FOLDER)).filter((name) => /\.ya?ml$/.test(name));

type Step = { uses?: string; run?: string; with?: Record<string, unknown> };
type Job = { steps?: Step[]; uses?: string; "timeout-minutes"?: number };

for (const file of files) {
  describe(`.github/workflows/${file}`, async () => {
    const text = await readFile(join(FOLDER, file), "utf8");
    const workflow = parse(text) as { permissions?: unknown; jobs: Record<string, Job> };
    const steps = Object.values(workflow.jobs).flatMap((job) => job.steps ?? []);

    it("sets top-level permissions, so no job gets the default token scope", () =>
      assert.ok(workflow.permissions !== undefined));

    it("pins every remote action and workflow to a full commit SHA, with its version in a comment", () => {
      for (const line of text.split("\n").filter((l) => /^\s*(- )?uses: [^.]/.test(l))) {
        assert.match(line, /uses: [\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/, line.trim());
      }
    });

    it("never persists the checkout's credentials", () => {
      for (const step of steps.filter((s) => s.uses?.startsWith("actions/checkout@"))) {
        assert.equal(step.with?.["persist-credentials"], false);
      }
    });

    it("never expands event text into a shell script", () => {
      for (const step of steps.filter((s) => s.run)) assert.doesNotMatch(step.run!, /\$\{\{\s*github\.event\./);
    });

    it("gives every job that runs steps a timeout", () => {
      for (const [name, job] of Object.entries(workflow.jobs)) {
        if (job.steps) assert.ok(job["timeout-minutes"], `${name} has no timeout-minutes`);
      }
    });
  });
}

it("has at least one workflow to check", () => assert.ok(files.length > 0));
