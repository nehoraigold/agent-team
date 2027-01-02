import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RouteBacklog } from "../../src/engine/route-backlog.ts";
import { WipRules } from "../../src/engine/wip.ts";
import { StatusVocabulary } from "../../src/status/status-vocabulary.ts";
import { FakeGitHub } from "../support/fake-github.ts";
import { OWNER, engineFor } from "../support/engine.ts";
import { teamFor } from "../support/team.ts";

async function rules(name: "app" | "backend" = "backend") {
  const team = await teamFor(name);
  return new WipRules(team, new StatusVocabulary(team));
}

const issues = (github: FakeGitHub) => github.issues.listOpen();
const prs = (github: FakeGitHub) => github.pulls.listOpen();

describe("WipRules.usage", () => {
  it("counts the developer's issues and agent PRs; an issue with a PR counts as that PR, only if an agent opened it", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 1, labels: ["developer: to do"] })
      .addIssue({ number: 2, labels: ["developer: working"] })
      .addIssue({ number: 3, labels: ["developer: working"] })
      .addIssue({ number: 4, labels: ["developer: asking owner"] })
      .addIssue({ number: 5, labels: ["developer: to do"], body: "Depends on: #4" })
      .addIssue({ number: 6, labels: ["developer: to do", "area: platform"] })
      .addPr({ number: 10, closes: [3] })
      .addPr({ number: 11, author: OWNER, closes: [2] });
    const usage = (await rules()).usage(await issues(github), await prs(github));
    assert.deepEqual(usage, { developer: 2, waiting: 1, planning: { "tech-plan": 0, "test-plan": 0 } });
  });

  it("counts each planning stage's active, actionable issues", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 1, labels: ["designer: to do"] })
      .addIssue({ number: 2, labels: ["designer: working"] })
      .addIssue({ number: 3, labels: ["designer: backlog"] })
      .addIssue({ number: 4, labels: ["architect: blocked"] })
      .addIssue({ number: 5, labels: ["platform: to do"] })
      .addIssue({ number: 6, labels: ["pm: to do"] })
      .addIssue({ number: 7, labels: ["owner: to do"] });
    const app = await rules("app");
    const usage = app.usage(await issues(github), await prs(github));
    assert.deepEqual(usage, { developer: 0, waiting: 0, planning: { design: 2, "tech-plan": 0, "test-plan": 0 } });
    assert.equal(app.line(usage), "WIP: developer 0/5 (0 waiting), design 2/3, tech-plan 0/3, test-plan 0/3");
  });
});

describe("WipRules.admissions", () => {
  it("lets the backlog in, most urgent and oldest first, until a cap is full", async () => {
    const github = new FakeGitHub();
    for (const number of [1, 2]) github.addIssue({ number, labels: ["qa: to do"] });
    github
      .addIssue({ number: 7, labels: ["qa: backlog", "P3"] })
      .addIssue({ number: 5, labels: ["qa: backlog", "P2"] })
      .addIssue({ number: 6, labels: ["qa: backlog", "P2"] });
    const admitted = (await rules()).admissions(await issues(github), await prs(github));
    assert.deepEqual(admitted, [{ issue: 5, status: "qa: to do" }]);
  });

  it("lets nothing in while enough work waits for the developer, in a sweep", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 1, labels: ["developer: to do"] })
      .addIssue({ number: 2, labels: ["developer: to do"] })
      .addIssue({ number: 3, labels: ["qa: backlog"] });
    assert.deepEqual((await rules()).admissions(await issues(github), await prs(github)), []);
  });

  it("lets the event's issue in whenever there's room, and only it", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 1, labels: ["developer: to do"] })
      .addIssue({ number: 2, labels: ["developer: to do"] })
      .addIssue({ number: 3, labels: ["qa: backlog"] })
      .addIssue({ number: 4, labels: ["qa: backlog"] });
    assert.deepEqual((await rules()).admissions(await issues(github), await prs(github), 4), [
      { issue: 4, status: "qa: to do" },
    ]);
  });

  it("holds everything but urgent and platform work once the developer cap is full", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 1, labels: ["developer: working"] })
      .addIssue({ number: 2, labels: ["architect: backlog", "P2"] })
      .addIssue({ number: 3, labels: ["architect: backlog", "P1"] })
      .addIssue({ number: 4, labels: ["architect: backlog", "area: platform"] })
      .addIssue({ number: 5, labels: ["developer: backlog"] });
    for (const number of [10, 11, 12, 13]) github.addPr({ number });
    const admitted = (await rules()).admissions(await issues(github), await prs(github));
    assert.deepEqual(
      admitted.map((a) => a.issue),
      [3, 4],
    );
  });

  it("lets a developer backlog issue in while the developer cap has room, and counts it", async () => {
    const github = new FakeGitHub();
    for (const number of [5, 6, 7, 8, 9, 10]) github.addIssue({ number, labels: ["developer: backlog"] });
    const admitted = (await rules()).admissions(await issues(github), await prs(github));
    assert.deepEqual(
      admitted.map((a) => a.issue),
      [5, 6, 7, 8, 9],
    );
  });

  it("always lets in a stage with no limit, and skips backlog issues that wait on something", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 1, labels: ["pm: backlog"] })
      .addIssue({ number: 2, labels: ["qa: backlog"], body: "Depends on: #1" });
    assert.deepEqual((await rules()).admissions(await issues(github), await prs(github)), [
      { issue: 1, status: "pm: to do" },
    ]);
  });
});

describe("RouteBacklog", () => {
  it("moves what the rules admit and logs the usage", async () => {
    const github = new FakeGitHub().addIssue({ number: 3, labels: ["qa: backlog"] });
    const { context, io } = await engineFor("backend", github);
    assert.equal(await new RouteBacklog(context).run(), 1);
    assert.deepEqual(github.labelsOf(3), ["qa: to do"]);
    assert.match(io.lines[0]!, /^WIP: developer 0\/5/);
  });
});
