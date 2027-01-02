import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { getFileInfo } from "prettier";
import { parse } from "yaml";
import { loadConfig } from "../src/config/load-config.ts";
import { ROOT, SCHEMA, textSource } from "./support/team.ts";
import { TEMPLATES, WORKFLOWS, isEntryPoint, readWorkflows } from "./support/workflow-files.ts";

// agent-team runs its own team as a calling repo (#6). Its entry points are the templates plus one pin, so the
// guardrail and contract tests on the templates cover them too.
const own = (await readWorkflows(WORKFLOWS)).filter((workflow) => isEntryPoint(workflow.file));
const templates = await readWorkflows(TEMPLATES);
/** A template's placeholder pin, and a real one. Before the first tag, the comment names main instead. */
const PLACEHOLDER = /@0{64} # v1\.0\.0$/m;
const PIN = /@([0-9a-f]{64}) # (v\d+\.\d+\.\d+|main, before v1\.0\.0)$/m;

it("AC-1: agent-team's entry points are the templates, with one pin shared by every file", () => {
  assert.deepEqual(
    own.map((workflow) => workflow.file),
    templates.map((template) => template.file),
  );
  const pins = own.map((workflow) => PIN.exec(workflow.text)?.[0]);
  assert.ok(pins[0], `${own[0]?.file} has no pinned agent-team commit`);
  assert.equal(new Set(pins).size, 1, `the entry points pin different commits: ${[...new Set(pins)].join(", ")}`);
  for (const [i, workflow] of own.entries()) {
    assert.equal(
      workflow.text,
      templates[i]!.text.replace(PLACEHOLDER, pins[0]!),
      `${workflow.file} differs from its template`,
    );
  }
});

it("AC-3: agent-team's own config is one the schema accepts", async () => {
  const text = await readFile(join(ROOT, ".github/agent-team/config.yml"), "utf8");
  assert.equal((await loadConfig(textSource(text), SCHEMA)).version, 1);
});

// A protected path that names nothing protects nothing, so a typo would leave a guardrail file open (#75).
it("protects only paths that exist, including the rules and the code that enforces them", async () => {
  const config = await loadConfig(
    textSource(await readFile(join(ROOT, ".github/agent-team/config.yml"), "utf8")),
    SCHEMA,
  );
  const listed = config["protected-paths"] ?? [];
  for (const path of listed) await access(join(ROOT, path));
  for (const guardrail of [
    "catalog/trust.yml",
    "catalog/transitions.yml",
    "catalog/stages.yml",
    "bin/",
    "src/commands/set-status.ts",
    "src/commands/enable-auto-merge.ts",
    "src/config/config-sources.ts",
    "src/engine/instructions.ts",
    "src/engine/stage-queue.ts",
    "src/cli/commands/issue-stage.ts",
    "src/github/gh-timeline.ts",
  ])
    assert.ok(listed.includes(guardrail), guardrail);
});

// An agent's run checks agent-team out at the pin into .agent-team/, and its own commands run from there (#97).
it("keeps the formatter out of the .agent-team/ copy in an agent's run", async () => {
  const isIgnored = async (path: string) =>
    (await getFileInfo(join(ROOT, path), { ignorePath: join(ROOT, ".prettierignore") })).ignored;
  assert.equal(await isIgnored(".agent-team/test/golden/team.developer.yml"), true);
  assert.equal(await isIgnored(".agent-team/src/cli/set-status.ts"), true);
  assert.equal(await isIgnored("src/cli/set-status.ts"), false);
});

it("gives agent-team a Setup action that takes no inputs", async () => {
  const setup = parse(await readFile(join(ROOT, ".github/agent-team/setup/action.yml"), "utf8"));
  assert.equal(setup.runs.using, "composite");
  assert.equal(setup.inputs, undefined);
});
