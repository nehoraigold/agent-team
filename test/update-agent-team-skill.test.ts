import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { parse } from "yaml";
import { ROOT } from "./support/team.ts";

const SKILL = join(ROOT, ".claude/skills/update-agent-team/SKILL.md");
const FRONTMATTER = /^---\n(.*?)\n---\n/s;

it("AC-1: only a person can start /update-agent-team, and it allows itself no tools", async () => {
  const frontmatter = FRONTMATTER.exec(await readFile(SKILL, "utf8"))?.[1];
  assert.ok(frontmatter, "SKILL.md has no frontmatter");
  const settings = parse(frontmatter);
  assert.equal(settings.name, "update-agent-team");
  assert.equal(settings["disable-model-invocation"], true);
  assert.ok(!("allowed-tools" in settings), "allowed-tools would skip the permission prompts");
});
