import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { before, describe, it } from "node:test";
import { parse } from "yaml";
import { loadConfig } from "../src/config/load-config.ts";
import { ENTRY_POINTS, REVIEWS_CHECK, fixConflictsTitle } from "../src/protocol/protocol.ts";
import { assertGolden } from "./support/golden.ts";
import { ROOT, SCHEMA, textSource } from "./support/team.ts";
import {
  TEMPLATES,
  WORKFLOWS,
  callInterface,
  describePermissions,
  grants,
  isEntryPoint,
  readWorkflows,
  requiredPermissions,
  type Job,
  type Workflow,
} from "./support/workflow-files.ts";

// The calling repo's workflow YAML is its API to the team (CONTRACT.md §5). These tests hold both sides to it.
const workflows = (await readWorkflows(WORKFLOWS)).filter((workflow) => !isEntryPoint(workflow.file));
const templates = await readWorkflows(TEMPLATES);
const byFile = new Map(workflows.map((workflow) => [workflow.file, workflow]));
const publicWorkflows = workflows.filter((w) => !w.file.startsWith("_") && w.file !== "ci.yml");
/** agent-team is a SHA-256 repo, so its commit IDs have 64 characters. */
const REMOTE = /^nehoraigold\/agent-team\/\.github\/workflows\/([\w-]+\.yml)@[0-9a-f]{64}$/;

/** Checks a job that calls a reusable workflow against that workflow's interface. */
function checkCall(caller: string, job: Job, called: Workflow, granted: Workflow["permissions"]) {
  const { inputs, secrets } = callInterface(called);
  const given = Object.keys(job.with ?? {});
  for (const key of given) assert.ok(key in inputs, `${caller} passes ${key}, which ${called.file} doesn't take`);
  for (const [name, input] of Object.entries(inputs)) {
    if (input.required) assert.ok(given.includes(name), `${caller} doesn't pass ${name} to ${called.file}`);
  }
  for (const key of Object.keys(job.secrets ?? {})) assert.ok(key in secrets, `${caller} passes secret ${key}`);
  if (called.file === "_engine.yml") assert.ok(job.permissions, `${caller} must grant _engine.yml its permissions`);
  else
    assert.deepEqual(
      grants(granted ?? {}, requiredPermissions(called)),
      [],
      `${caller} grants too little to ${called.file}`,
    );
}

// GitHub matches a required check by its exact name, so a renamed job would leave every PR waiting (#20).
it("names the reviews check as GitHub does: the entry point's job / require-reviews / the engine's job", () => {
  const jobsOf = (workflow: Workflow | undefined) => Object.keys(workflow!.jobs);
  const [caller] = jobsOf(templates.find((template) => template.file === ENTRY_POINTS.review));
  const called = jobsOf(byFile.get("review.yml")).find((job) => job === "require-reviews");
  const [inner] = jobsOf(byFile.get("_engine.yml"));
  assert.equal(`${caller} / ${called} / ${inner}`, REVIEWS_CHECK);
  for (const workflow of [...workflows, ...templates])
    assert.doesNotMatch(workflow.text, /review \/ require-reviews(?! \/ run)/, workflow.file);
});

describe("calls inside agent-team", () => {
  for (const workflow of workflows) {
    for (const [name, job] of Object.entries(workflow.jobs).filter(([, j]) => j.uses?.startsWith("./"))) {
      it(`${workflow.file} / ${name} matches ${job.uses}`, () => {
        const called = byFile.get(job.uses!.replace("./.github/workflows/", ""));
        assert.ok(called, `${job.uses} doesn't exist`);
        checkCall(`${workflow.file} / ${name}`, job, called, job.permissions ?? workflow.permissions);
      });
    }
  }

  it("calls each internal workflow only from agent-team", () => {
    for (const template of templates) assert.doesNotMatch(template.text, /workflows\/_/);
  });

  it("makes every public workflow reusable, and every internal one too", () => {
    for (const workflow of workflows.filter((w) => w.file !== "ci.yml"))
      assert.ok(workflow.on.workflow_call !== undefined, workflow.file);
  });
});

describe("the entry point templates", () => {
  for (const template of templates) {
    describe(template.file, () => {
      const jobs = Object.values(template.jobs);
      const target = REMOTE.exec(jobs[0]?.uses ?? "")?.[1];

      it("calls exactly one public workflow, at a pinned commit", () => {
        assert.equal(jobs.length, 1);
        assert.ok(target && publicWorkflows.some((w) => w.file === target), jobs[0]?.uses);
      });

      it("grants exactly what the public workflow needs, and passes only its inputs and secrets", () => {
        const called = byFile.get(target!)!;
        assert.deepEqual(template.permissions, requiredPermissions(called));
        checkCall(template.file, jobs[0]!, called, template.permissions);
        assert.deepEqual(Object.keys(jobs[0]!.secrets ?? {}), Object.keys(callInterface(called).secrets));
      });
    });
  }

  it("cover every public workflow", () => {
    const called = templates.map((t) => REMOTE.exec(Object.values(t.jobs)[0]!.uses!)![1]).sort();
    assert.deepEqual(called, publicWorkflows.map((w) => w.file).sort());
  });

  it("include every entry point the engine starts by name", () => {
    for (const file of Object.values(ENTRY_POINTS))
      assert.ok(
        templates.some((t) => t.file === file),
        file,
      );
  });

  it("keep agent-fix-conflicts.yml's run-name in step with the title the engine reads", () => {
    const runName = templates.find((t) => t.file === ENTRY_POINTS.fixConflicts)!["run-name"]!;
    assert.equal(runName.replace("${{ inputs.pr }}", "42"), fixConflictsTitle(42));
  });

  it("start with a config that the schema accepts", async () => {
    const text = await readFile(join(ROOT, "templates/.github/agent-team/config.yml"), "utf8");
    assert.equal((await loadConfig(textSource(text), SCHEMA)).version, 1);
  });

  it("start with a Setup action that takes no inputs", async () => {
    const setup = parse(await readFile(join(ROOT, "templates/.github/agent-team/setup/action.yml"), "utf8"));
    assert.equal(setup.runs.using, "composite");
    assert.equal(setup.inputs, undefined);
  });
});

// A local skill reads protocol names instead of copying them (CONTRACT.md §10), and no test runs its prompt.
describe("the /open-issue skill", () => {
  const LABELS = "catalog/labels.yml";
  const TRIAGE_ROLE = "roles/product-manager.md";
  const READ_ONLY = [
    "Bash(git fetch origin)",
    "Bash(gh api user --jq .login)",
    "Bash(gh repo view:*)",
    "Bash(gh issue list:*)",
    "Bash(gh issue view:*)",
  ];
  const read = (path: string) => readFile(join(ROOT, path), "utf8");
  let skill: string;
  before(async () => {
    skill = await read(".claude/skills/open-issue/SKILL.md");
  });

  it("AC-6: copies no priority, type label or section name", async () => {
    const labels = parse(await read(LABELS));
    const template = /^## Stage: triage[^]*?^```\n([^]*?)^```/m.exec(await read(TRIAGE_ROLE))![1]!;
    const sections = [...template.matchAll(/^## (.+)$/gm)].map((match) => match[1]!);
    const types = Object.keys(labels.types.values).map((key) => `type: ${key}`);
    const priorities = Object.keys(labels.priorities);
    for (const names of [sections, types, priorities]) assert.ok(names.length > 0);
    const copied = [...sections, ...types, ...priorities].filter((name) => new RegExp(`\\b${name}\\b`).test(skill));
    assert.deepEqual(copied, []);
  });

  it("AC-7: names the files it reads them from", () => {
    for (const source of [LABELS, TRIAGE_ROLE, ENTRY_POINTS.pipeline]) assert.ok(skill.includes(source), source);
  });

  it("AC-11: looks for duplicates among every open issue", () => {
    const command = /gh issue list .*?(?=`|$)/m.exec(skill)?.[0] ?? "";
    assert.match(command, /--state open\b/);
    assert.ok(Number(/--limit (\d+)/.exec(command)?.[1]) >= 1000, command);
  });

  it("reads the pin from the default branch it looks up, never from a hardcoded main", () => {
    assert.match(skill, /defaultBranchRef/);
    assert.doesNotMatch(skill, /origin[ /]main\b/);
  });

  it("AC-13: starts only when typed, and pre-approves only commands that read", () => {
    const frontmatter = parse(/^---\n([^]*?)\n---\n/.exec(skill)![1]!);
    assert.equal(frontmatter["disable-model-invocation"], true);
    const unexpected = frontmatter["allowed-tools"].split(/,\s*/).filter((tool: string) => !READ_ONLY.includes(tool));
    assert.deepEqual(unexpected, []);
  });
});

// The engine signs off only on a first line that is exactly "approved" (#30), so the rule agents and the owner read
// must say the same.
it('WORKFLOW.md states the sign-off rule the engine applies: a first line that is exactly "approved"', async () => {
  const workflow = await readFile(join(ROOT, "WORKFLOW.md"), "utf8");
  assert.match(workflow, /A reply signs off only if its first line is exactly "approved"/);
  assert.match(workflow, /reply with "approved" on the first line, and any answers or changes on the lines below it/);
});

it("matches the reviewed list of interfaces: every public workflow, and every entry point's triggers", () => {
  const lines = publicWorkflows.flatMap((workflow) => {
    const { inputs, secrets } = callInterface(workflow);
    const inputText =
      Object.entries(inputs)
        .map(([n, i]) => `${n}${i.required ? "" : "?"}: ${i.type}`)
        .join(", ") || "none";
    return [
      `${workflow.file}`,
      `  inputs: ${inputText}`,
      `  secrets: ${Object.keys(secrets).join(", ") || "none"}`,
      `  permissions: ${describePermissions(requiredPermissions(workflow))}`,
    ];
  });
  const entries = templates.map((template) => {
    const on = Object.entries(template.on).map(([event, spec]) =>
      spec?.types ? `${event} (${spec.types.join(", ")})` : event,
    );
    return `${template.file} → ${REMOTE.exec(Object.values(template.jobs)[0]!.uses!)![1]}: ${on.join(", ")}`;
  });
  assertGolden("interfaces.txt", ["Public workflows", ...lines, "", "Entry points", ...entries].join("\n") + "\n");
});

// /platform runs with the owner's credentials; only a typed /platform may start it, never the model (#41).
it("keeps /platform owner-only: its frontmatter parses and disables model invocation", async () => {
  const skill = await readFile(join(ROOT, ".claude/skills/platform/SKILL.md"), "utf8");
  const frontmatter = parse(/^---\n([^]*?)\n---\n/.exec(skill)![1]!);
  assert.equal(frontmatter.name, "platform");
  assert.equal(frontmatter["disable-model-invocation"], true);
});
