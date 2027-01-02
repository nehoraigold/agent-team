import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { parse } from "yaml";
import { COMMANDS } from "../src/cli/engine.ts";
import { runEngine } from "./support/engine-cli.ts";
import { FakeGitHub } from "./support/fake-github.ts";
import { ROOT, realCatalog } from "./support/team.ts";
import { TEMPLATES, WORKFLOWS, isEntryPoint, readWorkflows, type Job, type Step } from "./support/workflow-files.ts";

// The guardrails every workflow keeps (CONTRACT.md §7), checked statically on agent-team's workflows, the
// calling-repo templates, and the engine's composite action.
const workflows = (await readWorkflows(WORKFLOWS)).filter((workflow) => !isEntryPoint(workflow.file));
const templates = await readWorkflows(TEMPLATES);
const action = {
  file: "actions/prepare-engine/action.yml",
  text: await readFile(join(ROOT, "actions/prepare-engine/action.yml"), "utf8"),
};
const catalog = await realCatalog();

/** The steps that can't use bin/engine: one runs before agent-team is checked out, one deletes the copy it's in. */
const INLINE_STEPS = ["Find the pinned agent-team commit", "Delete the agent's copy of agent-team"];

for (const workflow of [...workflows, ...templates]) {
  const steps = Object.values(workflow.jobs).flatMap((job) => job.steps ?? []);
  describe(workflow.file, () => {
    it("sets top-level permissions, except _engine.yml, whose one job inherits its caller's", () => {
      if (workflow.file === "_engine.yml") {
        assert.equal(workflow.permissions, undefined);
        assert.ok(Object.values(workflow.jobs).every((job) => job.permissions === undefined));
      } else assert.ok(workflow.permissions !== undefined);
    });

    it("never passes secrets: inherit", () => assert.doesNotMatch(workflow.text, /secrets:\s*inherit/));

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

for (const file of [...workflows, ...templates, action]) {
  it(`${file.file} pins every remote action and workflow to a full commit ID, with its version in a comment`, () => {
    // 40 characters in a SHA-1 repo, 64 in a SHA-256 one such as agent-team.
    for (const line of file.text.split("\n").filter((l) => /^\s*(- )?uses: [^.]/.test(l))) {
      assert.match(line, /uses: [\w.-]+\/[\w./-]+@([0-9a-f]{40}|[0-9a-f]{64}) # v\d+\.\d+\.\d+$/, line.trim());
    }
  });
}

/** What engine plan outputs for a kind, in a repo that's set up. */
async function planKeys(kind: string): Promise<readonly string[]> {
  const { code, io } = await runEngine(["plan", kind], {
    github: new FakeGitHub().addPr({ number: 9 }),
    event: { name: "pull_request", payload: { pull_request: { number: 9 } } },
    env: { PR: "9", ROUTINE_ROLE: "architect" },
  });
  assert.equal(code, 0, io.errors.join());
  return Object.keys(JSON.parse(io.outputs.plan!));
}

describe("agent-team's engine workflows", () => {
  const PLAN = "fromJSON(needs.team.outputs.plan)";
  const conditionsOf = ({ if: condition }: Step | Job) => condition!.replace(/^\$\{\{ | \}\}$/g, "").split(" && ");
  const engine = workflows.filter((workflow) => workflow.file !== "ci.yml");

  const steps = engine.flatMap((workflow) => Object.values(workflow.jobs).flatMap((job) => job.steps ?? []));

  it("states which instructions win only in WORKFLOW.md, and the agent's prompt points there (#95)", async () => {
    const workflow = await readFile(join(ROOT, "WORKFLOW.md"), "utf8");
    assert.match(
      workflow.split("\n## ")[0]!,
      /the first of these wins: your `team\.yml` \([^)]*\), this file, your base role, your repo's add-on, then the repo's `CLAUDE\.md`\./,
    );
    const prompt = workflows.find(({ file }) => file === "_agent.yml")!.text.replace(/\s+/g, " ");
    assert.match(prompt, /Where they disagree, the start of WORKFLOW\.md says which one wins\./);
    assert.doesNotMatch(prompt, /three win|contradicts/);
  });

  it("offers and schedules in the template only routines the catalog has (#10)", () => {
    const text = templates.find(({ file }) => file === "agent-schedule.yml")!.text;
    const offered = /options: \[([^\]]+)\]/.exec(text)![1]!.split(", ");
    const routines = catalog.roles.filter((role) => role.routine !== undefined).map((role) => role.id);
    assert.deepEqual([...offered].sort(), routines.sort());
    const crons = [...text.matchAll(/- cron: "([^"]+)" # ([\w-]+):/g)];
    assert.deepEqual(crons.map((match) => match[2]!).sort(), routines);
    for (const [, cron, role] of crons.slice(0, -1))
      assert.ok(text.includes(`github.event.schedule == '${cron}' && '${role}'`), role);
  });

  it("hold no logic in run steps: each calls bin/engine, except the two that run without a copy to trust", () => {
    const inline = steps.filter((step: Step) => step.run && !step.run.includes(".agent-team/bin/engine"));
    assert.deepEqual(inline.map((step) => step.name).sort(), [...INLINE_STEPS].sort());
  });

  it("call only engine commands that exist", () => {
    const called = steps.flatMap((step) => [...(step.run ?? "").matchAll(/bin\/engine ([a-z-]+)/g)].map((m) => m[1]!));
    const passed = workflows
      .flatMap(({ jobs }) => Object.values(jobs))
      .filter((job) => job.uses === "./.github/workflows/_engine.yml")
      .map((job) => String(job.with!.command));
    for (const command of [...called, ...passed]) assert.ok(command in COMMANDS, command);
    assert.ok(called.length >= 5 && passed.length >= 5);
  });

  it("run Claude only in _agent.yml, the one place with trusted instructions and the engine's checks", () => {
    const runsClaude = [...workflows, ...templates].filter((workflow) =>
      workflow.text.includes("anthropics/claude-code-action@"),
    );
    assert.deepEqual(
      runsClaude.map((workflow) => workflow.file),
      ["_agent.yml"],
    );
  });

  it("hand the Claude token only to claude-code-action, and to the check that it was passed", () => {
    for (const step of steps.filter((s) => JSON.stringify(s).includes("CLAUDE_CODE_OAUTH_TOKEN"))) {
      const isAgent = step.uses?.startsWith("anthropics/claude-code-action@");
      assert.ok(isAgent || step.name === "Require the Claude token", step.name ?? step.uses);
    }
    const engineFile = engine.find((workflow) => workflow.file === "_engine.yml")!;
    assert.doesNotMatch(engineFile.text, /CLAUDE_CODE_OAUTH_TOKEN/);
  });

  it("give the token check only whether the token is set, never the token itself", () => {
    const check = steps.filter((step) => step.name === "Require the Claude token");
    assert.equal(check.length, 1);
    assert.deepEqual(check[0]!.env, { HAS_TOKEN: "${{ secrets.CLAUDE_CODE_OAUTH_TOKEN != '' }}" });
  });

  it("name the agents' and the engine's accounts exactly as catalog/trust.yml does", () => {
    const bots = new Set(
      [...engine, ...templates].flatMap((w) => [...w.text.matchAll(/'([\w-]+\[bot\])'/g)].map((m) => m[1]!)),
    );
    assert.deepEqual([...bots].sort(), [catalog.trust.bot, catalog.trust.engine].sort());
  });

  it("tell the review check which reviewers the plan started, as well as their result (#133)", () => {
    const { args } = engine.find((workflow) => workflow.file === "review.yml")!.jobs["require-reviews"]!.with!;
    assert.deepEqual(JSON.parse(String(args)), [
      `\${{ ${PLAN}.pr }}`,
      "${{ needs.reviewer.result }}",
      `\${{ join(${PLAN}.reviewers.*.role, ',') }}`,
    ]);
  });

  it("check out agent-team only at the pinned commit", () => {
    for (const step of steps.filter((s) => s.with?.path === ".agent-team")) {
      assert.match(
        String(step.with!.ref),
        /^\$\{\{ (inputs\.team_sha|needs\.team\.outputs\.sha|steps\.pin\.outputs\.sha) \}\}$/,
      );
    }
  });

  it("tell the agent's set-status which role it is, as the role this job runs", () => {
    const agent = engine.find((workflow) => workflow.file === "_agent.yml")!.jobs.run!.steps!;
    const step = agent.find((candidate) => candidate.uses?.startsWith("anthropics/claude-code-action@"))!;
    assert.deepEqual(step.env, { AGENT_TEAM_ROLE: "${{ inputs.role }}" });
  });

  // Checkout reuses the git state of a folder that exists, so a hook the agent left there would run (#80).
  it("delete the agent's copy of agent-team and check it out again before any check, or run no check at all", () => {
    const agent = engine.find((workflow) => workflow.file === "_agent.yml")!.jobs.run!.steps!;
    const at = agent.findIndex((step) => step.uses?.startsWith("anthropics/claude-code-action@"));
    const [remove, checkout, prepare, ...checks] = agent.slice(at + 1);
    assert.deepEqual(remove, {
      name: "Delete the agent's copy of agent-team",
      id: "remove-copy",
      if: "always()",
      run: "sudo rm -rf .agent-team",
    });
    assert.match(checkout!.uses!, /^actions\/checkout@/);
    assert.equal(checkout!.with?.path, ".agent-team");
    assert.equal(prepare!.uses, "./.agent-team/actions/prepare-engine");
    // Without always(), a failed or timed-out agent would leave Finish no engine to send the issue back with.
    for (const step of [checkout!, prepare!]) assert.ok(conditionsOf(step).includes("always()"), step.uses);
    for (const step of [checkout!, prepare!, ...checks]) {
      assert.ok(conditionsOf(step).includes("steps.remove-copy.outcome == 'success'"), step.name ?? step.uses);
      assert.doesNotMatch(step.if!, /\|\|/, "an || could run the step without the deletion");
    }
    assert.ok(checks.every((step) => step.run?.startsWith(".agent-team/bin/engine ")));
  });

  it("limits the agent step by its own timeout, and the job by the longer one (#15)", () => {
    const job = engine.find((workflow) => workflow.file === "_agent.yml")!.jobs.run!;
    const agent = job.steps!.find((step) => step.uses?.startsWith("anthropics/claude-code-action@"))!;
    const settings = "fromJSON(needs.prepare.outputs.settings)";
    assert.equal(agent["timeout-minutes"], `\${{ ${settings}.timeout }}`);
    assert.equal(job["timeout-minutes"], `\${{ ${settings}.job_timeout }}`);
  });

  it("run the pipeline when this repo's own PR closes either way, and look for conflicts only after a merge (#100)", () => {
    const { jobs } = engine.find((workflow) => workflow.file === "on-merge.yml")!;
    assert.equal(jobs.team!.if, "github.event.pull_request.head.repo.full_name == github.repository");
    assert.equal(jobs["run-pipeline"]!.if, `${PLAN}.commands`);
    assert.match(jobs["find-conflicts"]!.if!, /&& github\.event\.pull_request\.merged$/);
  });

  it("start nothing after an empty plan, as in a repo with no config yet (#12)", () => {
    // It runs only if an agent job did, and a job that the plan starts can't be one without a plan.
    const afterAgents = ["pipeline.yml find-conflicts"];
    for (const { file, jobs } of engine.filter((workflow) => "team" in workflow.jobs)) {
      for (const [name, job] of Object.entries(jobs)) {
        const needs = [job.needs ?? []].flat();
        const byPlan = job.if?.includes(PLAN);
        // GitHub skips a job when one it needs was skipped, unless its "if" says to run anyway.
        const follows = needs.some((need) => need !== "team") && !/always\(\)|cancelled\(\)/.test(job.if ?? "");
        const id = `${file} ${name}`;
        if (needs.includes("team")) assert.ok(byPlan || follows || afterAgents.includes(id), id);
      }
    }
  });

  // A misspelled key reads as null on GitHub, so its job would be skipped in every repo while the run stays green.
  it("read only what their plan outputs, in conditions that are false on an empty plan (#124)", async () => {
    const startsNothingWhenEmpty = /^\.\w+(\[0\])?( != (null|''))?$/;
    for (const { file, text, jobs } of engine.filter((workflow) => "team" in workflow.jobs)) {
      const kind = String(jobs.team!.with!.plan);
      const keys = await planKeys(kind);
      for (const [, key] of text.replaceAll(PLAN, "PLAN").matchAll(/PLAN\.(\w+)/g))
        assert.ok(keys.includes(key!), `${file}: the ${kind} plan has no ${key}`);
      for (const [name, job] of Object.entries(jobs).filter(([, { if: condition }]) => condition?.includes(PLAN))) {
        const ofPlan = conditionsOf(job).filter((term) => term.includes(PLAN));
        assert.doesNotMatch(
          job.if!,
          /\|\||!\(/,
          `${file} ${name}: an || or a negated group could start it without a plan`,
        );
        assert.equal(ofPlan.length, 1, `${file} ${name}`);
        assert.ok(ofPlan[0]!.startsWith(PLAN), `${file} ${name}: ${ofPlan[0]}`);
        assert.match(ofPlan[0]!.slice(PLAN.length), startsNothingWhenEmpty, `${file} ${name}`);
      }
    }
  });

  it("run the reviewers again after each builder run on a PR that succeeded (#92, #61)", () => {
    const rerun = (file: string) => engine.find((workflow) => workflow.file === file)!.jobs["rerun-reviews"]!;
    for (const [file, builder, pr] of [
      ["pipeline.yml", "feedback", `${PLAN}.feedback_pr`],
      ["fix-conflicts.yml", "fix", "inputs.pr"],
    ] as const) {
      const job = rerun(file);
      assert.deepEqual([job.needs, job.if], [["team", builder], undefined], file);
      assert.equal(job.with!.command, "rerun-reviews", file);
      assert.equal(job.with!.args, `["\${{ ${pr} }}"]`, file);
    }
  });

  it("record every agent run, even a failed one, without ever failing the job (#89)", () => {
    const steps = engine.find((workflow) => workflow.file === "_agent.yml")!.jobs.run!.steps!;
    const summarize = steps.find((step) => step.name === "Summarize the run")!;
    assert.equal(summarize.if, "always() && steps.remove-copy.outcome == 'success'");
    assert.equal(summarize["continue-on-error"], true);
    assert.equal(summarize.run, '.agent-team/bin/engine summarize-run "$ROLE"');
    assert.deepEqual(summarize.env, {
      ROLE: "${{ inputs.role }}",
      MODEL: "${{ fromJSON(needs.prepare.outputs.settings).model }}",
      TEAM_SHA: "${{ inputs.team_sha }}",
      AGENT_OUTCOME: "${{ steps.agent.outcome }}",
      EXECUTION_FILE: "${{ steps.agent.outputs.execution_file }}",
    });
  });

  // Without AGENT_CONCLUSION, every timeout would read as an agent that never started.
  it("AC-5.1: always run the Finish step, and pass it everything the agent step says about how it ended", () => {
    const agent = engine.find((workflow) => workflow.file === "_agent.yml")!.jobs.run!.steps!;
    const finish = agent.find((step) => step.name === "Finish")!;
    assert.match(finish.if!, /always\(\)/);
    const { AGENT_OUTCOME, AGENT_CONCLUSION, EXECUTION_FILE } = finish.env!;
    assert.deepEqual(
      { AGENT_OUTCOME, AGENT_CONCLUSION, EXECUTION_FILE },
      {
        AGENT_OUTCOME: "${{ steps.agent.outcome }}",
        AGENT_CONCLUSION: "${{ steps.agent.outputs.conclusion }}",
        EXECUTION_FILE: "${{ steps.agent.outputs.execution_file }}",
      },
    );
  });
});

it("the engine's composite action parses and installs only runtime dependencies", () => {
  const parsed = parse(action.text) as { runs: { using: string; steps: Step[] } };
  assert.equal(parsed.runs.using, "composite");
  assert.ok(parsed.runs.steps.some((step) => step.run?.includes("npm ci --omit=dev --ignore-scripts")));
});

it("ci.yml cancels a PR's older run on a new push, but lets every run on main finish", () => {
  assert.deepEqual(workflows.find((workflow) => workflow.file === "ci.yml")?.concurrency, {
    group: "ci-${{ github.event_name == 'pull_request' && github.ref || github.sha }}",
    "cancel-in-progress": true,
  });
});
