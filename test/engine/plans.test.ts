import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { agentSettings, fixConflictsPlan, routineTask } from "../../src/engine/agent-settings.ts";
import { CLAIMING_EVENTS, housekeepingScope, planPipeline } from "../../src/engine/pipeline-plan.ts";
import { Team } from "../../src/team/team.ts";
import { OWNER } from "../support/engine.ts";
import { realCatalog, teamFor } from "../support/team.ts";
import { TEMPLATES, readWorkflows } from "../support/workflow-files.ts";

const issueEvent = (action: string, label?: string) => ({
  name: "issues",
  payload: { action, issue: { number: 7 }, ...(label ? { label: { name: label } } : {}) },
});
const prLabeled = (label: string, labels: string[] = []) => ({
  name: "pull_request",
  payload: {
    action: "labeled",
    label: { name: label },
    pull_request: { number: 9, labels: labels.map((name) => ({ name })), user: { login: "claude[bot]" } },
  },
});
const ownerReview = (state: string, reviewer = OWNER, author = "claude[bot]") => ({
  name: "pull_request_review",
  payload: {
    review: { state, user: { login: reviewer } },
    pull_request: { number: 9, labels: [], user: { login: author } },
  },
});

describe("planPipeline", async () => {
  const backend = await teamFor("backend");
  const app = await teamFor("app");
  const plan = (event: { name: string; payload: Record<string, any> }, team = backend) =>
    planPipeline(team, event, OWNER);

  it("runs every stage that runs in CI, and housekeeping, in a sweep", () => {
    for (const name of ["schedule", "workflow_dispatch"]) {
      const sweep = plan({ name, payload: {} });
      assert.deepEqual(
        sweep.stages.map((job) => job.stage),
        ["triage", "tech-plan", "test-plan", "develop"],
      );
      assert.equal(sweep.housekeeping, true);
      assert.equal(sweep.issue, "");
    }
    assert.deepEqual(plan({ name: "schedule", payload: {} }, app).stages[1], { stage: "design", role: "designer" });
  });

  it("runs one stage for its to do label, with the issue", () =>
    assert.deepEqual(plan(issueEvent("labeled", "qa: to do")), {
      stages: [{ stage: "test-plan", role: "qa-engineer" }],
      issue: "7",
      housekeeping: false,
      feedback_pr: "",
      feedback_role: "",
      owner_review: false,
    }));

  it("runs nothing for other labels, a local stage, or a stage the repo doesn't have", () => {
    for (const label of ["qa: working", "type: bug", "platform: to do", "designer: to do", "in review"]) {
      assert.deepEqual(plan(issueEvent("labeled", label)).stages, [], label);
    }
    assert.deepEqual(plan({ name: "issues", payload: { action: "labeled", issue: { number: 7 } } }).stages, []);
  });

  it("fixes a new issue's status through housekeeping", () => {
    assert.equal(plan(issueEvent("labeled", "qa: backlog")).housekeeping, false);
    assert.equal(plan(issueEvent("opened")).housekeeping, true);
    assert.equal(plan(issueEvent("closed")).housekeeping, false);
  });

  it("sends review feedback back to the builder", () => {
    const feedback = plan(prLabeled("review: changes requested"));
    assert.deepEqual([feedback.feedback_pr, feedback.feedback_role, feedback.owner_review], ["9", "developer", false]);
    assert.equal(plan(prLabeled("review: qa approved")).feedback_pr, "");
  });

  it("never sends feedback on a platform PR to the builder", () =>
    assert.equal(plan(prLabeled("review: changes requested", ["area: platform"])).feedback_pr, ""));

  it("sends the owner's 'request changes' review on an agent PR back to the builder", () => {
    assert.equal(plan(ownerReview("changes_requested")).owner_review, true);
    assert.equal(plan(ownerReview("commented")).feedback_pr, "");
    assert.equal(plan(ownerReview("changes_requested", "stranger")).feedback_pr, "");
    assert.equal(plan(ownerReview("changes_requested", OWNER, OWNER)).feedback_pr, "");
  });

  it("plans nothing for other events", () => {
    assert.deepEqual(plan({ name: "push", payload: {} }).stages, []);
    assert.equal(
      plan({ name: "pull_request_review", payload: { pull_request: { number: 1, labels: [], user: { login: "x" } } } })
        .feedback_pr,
      "",
    );
  });

  it("sends no feedback in a team with no builder", async () => {
    const catalog = await realCatalog();
    const noBuilder = new Team(
      { ...catalog, roles: catalog.roles.map((role) => ({ ...role, builds: false })) },
      backend.config,
    );
    assert.equal(planPipeline(noBuilder, prLabeled("review: changes requested"), OWNER).feedback_pr, "");
    assert.throws(() => fixConflictsPlan(noBuilder, 9), /nobody can fix conflicts/);
  });
});

// ReleaseStuck looks only at runs of CLAIMING_EVENTS for one that may hold an issue, so a trigger that can plan
// stages but is missing from the list would hide a live run and let the sweep release its issue.
it("lists in CLAIMING_EVENTS every pipeline trigger that can plan stages, and nothing else", async () => {
  const backend = await teamFor("backend");
  const pipeline = (await readWorkflows(TEMPLATES)).find((workflow) => workflow.file === "agent-pipeline.yml")!;
  const planning = Object.entries(pipeline.on).filter(([name, options]) => {
    const actions: string[] = options?.types ?? [""];
    return actions.some((action) => {
      const payload = {
        action,
        issue: { number: 1 },
        label: { name: "architect: to do" },
        pull_request: { number: 2, labels: [{ name: "review: changes requested" }], user: { login: "claude[bot]" } },
        review: { state: "changes_requested", user: { login: OWNER } },
      };
      return planPipeline(backend, { name, payload }, OWNER).stages.length > 0;
    });
  });
  assert.deepEqual(planning.map(([name]) => name).sort(), [...CLAIMING_EVENTS].sort());
});

describe("housekeepingScope", () => {
  it("is everything in a sweep, one issue's status for a new issue, and nothing otherwise", () => {
    assert.deepEqual(housekeepingScope({ name: "schedule", payload: {} }), { kind: "all" });
    assert.deepEqual(housekeepingScope(issueEvent("opened")), { kind: "status", issue: 7 });
    assert.deepEqual(housekeepingScope(issueEvent("labeled", "developer: backlog")), { kind: "none" });
    assert.deepEqual(housekeepingScope(issueEvent("labeled", "developer: to do")), { kind: "none" });
    assert.deepEqual(housekeepingScope({ name: "issues", payload: { action: "labeled", issue: { number: 7 } } }), {
      kind: "none",
    });
    assert.deepEqual(housekeepingScope({ name: "pull_request", payload: {} }), { kind: "none" });
  });
});

describe("agentSettings", async () => {
  const backend = await teamFor("backend");

  it("takes the role's catalog limits and the stage's task, and adds the repo's tools after the catalog's", () => {
    const settings = agentSettings(backend, "architect", { stageId: "tech-plan" });
    assert.equal(settings.model, "claude-opus-5-6");
    assert.deepEqual([settings.max_turns, settings.timeout, settings.setup], [80, 30, true]);
    assert.match(
      settings.allowed_tools,
      /^Read,Edit,.*,Bash\(\.agent-team\/bin\/set-status:\*\),Bash\(\.agent-team\/bin\/enable-auto-merge:\*\),Bash\(npm ci\),Bash\(npm run check\)$/,
    );
    assert.match(settings.task, /^Write the tech plan/);
    assert.equal(settings.extra_args, "");
  });

  it("makes a reviewer end with a verdict its job can read", () => {
    const { extra_args } = agentSettings(backend, "qa-engineer", { review: true });
    const schema = JSON.parse(/^--json-schema '(.*)'$/.exec(extra_args)![1]!);
    assert.deepEqual(schema.properties.verdict.enum, ["approved", "changes requested", "asking owner"]);
  });

  it("raises the limits for a one-off task, and gives no task without a stage", () => {
    const settings = agentSettings(backend, "product-manager", { oneOff: true });
    assert.deepEqual([settings.max_turns, settings.timeout, settings.task], [200, 55, ""]);
  });

  // If the job's limit came first, a timed-out agent would read as cancelled and never count as unfinished (#15).
  it("stops every role's agent before its job, with half an hour for the steps around it", async () => {
    const app = await teamFor("app"); // the one with a designer
    for (const { id } of app.ciRoles) {
      for (const oneOff of [false, true]) {
        const { timeout, job_timeout } = agentSettings(app, id, { oneOff });
        assert.equal(job_timeout - timeout, 30, id);
      }
    }
  });

  it("uses only the catalog's tools when the repo adds none", async () => {
    assert.doesNotMatch(agentSettings(await teamFor("minimal"), "developer").allowed_tools, /npm/);
  });

  it("refuses a role that doesn't run in CI here, or a stage that isn't the role's", () => {
    assert.throws(() => agentSettings(backend, "designer"), /"designer" isn't a role that runs in CI/);
    assert.throws(() => agentSettings(backend, "platform-engineer"), /isn't a role that runs in CI/);
    assert.throws(
      () => agentSettings(backend, "architect", { stageId: "develop" }),
      /"develop" isn't the architect's stage/,
    );
    assert.throws(
      () => agentSettings(backend, "architect", { stageId: "design" }),
      /"design" isn't the architect's stage/,
    );
  });
});

describe("routineTask and fixConflictsPlan", async () => {
  const backend = await teamFor("backend");

  it("runs the role's routine, or the owner's task with higher limits", () => {
    assert.deepEqual(routineTask(backend, "qa-engineer", " "), {
      role: "qa-engineer",
      task: "Do your nightly run on main.",
      one_off: false,
    });
    assert.deepEqual(routineTask(backend, "qa-engineer", "Check #4"), {
      role: "qa-engineer",
      task: "Check #4",
      one_off: true,
    });
  });

  it("tells the architect how many tech debt issues the repo allows, and leaves the owner's task as typed (#5)", () => {
    const allowed = (limit?: number) => {
      const limits = limit === undefined ? {} : { "weekly-tech-debt": limit };
      return routineTask(new Team(backend.catalog, { version: 1, limits }), "architect", "").task;
    };
    assert.match(allowed(), /at most 3 tech debt issues/);
    assert.match(allowed(7), /at most 7 tech debt issues/);
    assert.match(allowed(0), /at most 0 tech debt issues/);
    assert.equal(routineTask(backend, "architect", "Fix {this}").task, "Fix {this}");
  });

  it("fills every routine in the catalog, and refuses one with a placeholder it doesn't know (#5)", () => {
    for (const role of backend.catalog.roles.filter(({ routine }) => routine))
      assert.doesNotMatch(routineTask(backend, role.id, "").task, /[{}]/, role.id);
    const roles = backend.catalog.roles.map((role) => (role.routine ? { ...role, routine: "Do {what}." } : role));
    const odd = new Team({ ...backend.catalog, roles }, { version: 1 });
    assert.throws(() => routineTask(odd, "architect", ""), /No value for \{what\} in the routine of "architect"/);
  });

  it("refuses a role without a routine", () => {
    assert.throws(() => routineTask(backend, "developer", ""), /"developer" has no routine/);
  });

  it("gives conflict fixes to the builder", () => {
    const plan = fixConflictsPlan(backend, 9);
    assert.equal(plan.role, "developer");
    assert.match(plan.task, /^Continue PR #9: /);
  });
});
