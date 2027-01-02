import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { parse } from "yaml";
import { StatusVocabulary } from "../src/status/status-vocabulary.ts";
import { ROOT, teamFor } from "./support/team.ts";

// Everything else, such as posting a comment, asks the owner first. So does any other git show: a pattern
// here would also allow --output, which writes a file.
const READ_ONLY = [
  "Bash(git fetch origin main)",
  "Bash(git show origin/main:.github/workflows/agent-pipeline.yml)",
  "Bash(gh repo view:*)",
  "Bash(gh api user --jq .login)",
  "Bash(bin/owner-inbox:*)",
  "Bash(gh issue view:*)",
  "Bash(gh pr view:*)",
];

describe("the /owner-inbox skill", async () => {
  const text = await readFile(join(ROOT, ".claude", "skills", "owner-inbox", "SKILL.md"), "utf8");
  const frontmatter = parse(text.split("---\n")[1]!);

  it("AC-26: starts only when the owner types it", () => assert.equal(frontmatter["disable-model-invocation"], true));

  it("AC-26: pre-approves only commands that read", () =>
    assert.deepEqual(frontmatter["allowed-tools"].split(", "), READ_ONLY));

  it("AC-26: names no role status, review label or CI file", async () => {
    const vocabulary = new StatusVocabulary(await teamFor("app"));
    for (const status of vocabulary.all().filter(({ kind }) => kind === "role"))
      assert.ok(!text.includes(vocabulary.format(status)), vocabulary.format(status));
    assert.doesNotMatch(text, /review:|\bci\.ya?ml/);
  });
});
