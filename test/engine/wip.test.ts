import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WipLimits, startedSinceTriage } from "../../src/engine/wip.ts";
import { FakeGitHub } from "../support/fake-github.ts";
import { OWNER, engineFor } from "../support/engine.ts";

/** Whether a stage has room for an issue, in a repo with this GitHub, and what it says if not. */
async function admit(github: FakeGitHub, stageId: string, issue: number, repo: "app" | "backend" = "backend") {
  const { context, io, team } = await engineFor(repo, github);
  const [issues, prs] = await Promise.all([github.issues.listOpen(), github.pulls.listOpen()]);
  const limits = new WipLimits(context, team.stageById(stageId)!, issues, prs);
  return { admitted: await limits.admit(issues.find((candidate) => candidate.number === issue)!), lines: io.lines };
}

/** An issue an agent after triage has already worked on. */
function addStarted(github: FakeGitHub, number: number, label: string, workedOn = "architect: working") {
  return github.addIssue({ number, labels: [label] }).record(number, { kind: "labeled", label: workedOn });
}

/** The architect's stage at its limit of 3, one of them already waiting for its next turn. */
function fullPlanning(): FakeGitHub {
  const github = new FakeGitHub();
  for (const number of [1, 2]) github.addIssue({ number, labels: ["architect: working"] });
  return addStarted(github, 3, "architect: to do");
}

describe("WipLimits", () => {
  it("lets a new issue in while the stage and the developer have room", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 1, labels: ["architect: working"] })
      .addIssue({ number: 9, labels: ["architect: to do", "P2"] });
    assert.deepEqual(await admit(github, "tech-plan", 9), { admitted: true, lines: [] });
  });

  it("holds a new issue back while the stage is full, and says so", async () => {
    const github = fullPlanning().addIssue({ number: 9, labels: ["architect: to do", "P2"] });
    assert.deepEqual(await admit(github, "tech-plan", 9), {
      admitted: false,
      lines: ["#9 waits for room: developer 0/5, tech-plan 3/3."],
    });
  });

  it("doesn't count new issues that wait, or planning at other stages", async () => {
    const github = new FakeGitHub();
    for (const number of [1, 2, 3, 4]) github.addIssue({ number, labels: ["architect: to do"] });
    for (const number of [5, 6, 7]) github.addIssue({ number, labels: ["qa: working"] });
    assert.equal((await admit(github, "tech-plan", 4)).admitted, true);
  });

  it("holds new planning and new building back once the developer is full", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 1, labels: ["developer: working"] })
      .addIssue({ number: 8, labels: ["developer: to do"] })
      .addIssue({ number: 9, labels: ["architect: to do"] });
    addStarted(github, 2, "developer: to do");
    for (const number of [10, 11, 12]) github.addPr({ number });
    assert.deepEqual((await admit(github, "develop", 8)).lines, ["#8 waits for room: developer 5/5."]);
    assert.equal((await admit(github, "tech-plan", 9)).admitted, false);
  });

  it("counts an issue and its PR once, and no PR of the owner's", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 1, labels: ["developer: working"] })
      .addIssue({ number: 2, labels: ["developer: working"] })
      .addIssue({ number: 9, labels: ["developer: to do"] })
      .addPr({ number: 10, closes: [1] })
      .addPr({ number: 11, author: OWNER })
      .addPr({ number: 12 });
    assert.equal((await admit(github, "develop", 9)).admitted, true);
    github.addPr({ number: 13 }).addPr({ number: 14 });
    assert.deepEqual((await admit(github, "develop", 9)).lines, ["#9 waits for room: developer 5/5."]);
  });

  it("always lets in urgent work, platform work and work that has started, and counts no platform work", async () => {
    const github = fullPlanning()
      .addIssue({ number: 5, labels: ["architect: to do", "P1"] })
      .addIssue({ number: 6, labels: ["architect: to do", "P2", "area: platform"] });
    addStarted(github, 7, "architect: to do", "designer: working");
    for (const issue of [3, 5, 6]) assert.equal((await admit(github, "tech-plan", issue)).admitted, true, `#${issue}`);

    const platform = new FakeGitHub().addIssue({ number: 9, labels: ["architect: to do"] });
    for (const number of [1, 2, 3]) platform.addIssue({ number, labels: ["architect: working", "area: platform"] });
    assert.equal((await admit(platform, "tech-plan", 9)).admitted, true);
  });

  it("lets in an issue that another stage handed on", async () => {
    const github = fullPlanning();
    addStarted(github, 7, "architect: to do", "designer: working");
    assert.equal((await admit(github, "tech-plan", 7, "app")).admitted, true);
  });

  it("never limits a stage without a limit", async () => {
    const github = fullPlanning().addIssue({ number: 9, labels: ["pm: to do"] });
    assert.equal((await admit(github, "triage", 9)).admitted, true);
  });
});

describe("startedSinceTriage", () => {
  const handles = ["pm", "architect", "developer"];
  const started = (...labels: string[]) =>
    startedSinceTriage(
      labels.map((label) => ({ kind: "labeled" as const, label, actor: "x", at: "t" })),
      handles,
    );

  it("is true once a stage after triage worked on the issue, until it's triaged again", () => {
    assert.equal(started("pm: working", "architect: to do"), false);
    assert.equal(started("pm: working", "architect: working", "architect: to do"), true);
    assert.equal(started("architect: working", "pm: working", "developer: to do"), false);
  });

  it("looks only at added labels", () =>
    assert.equal(
      startedSinceTriage(
        [
          { kind: "unlabeled", label: "architect: working", actor: "x", at: "t" },
          { kind: "commented", body: "architect: working", actor: "x", at: "t" },
        ],
        handles,
      ),
      false,
    ));
});
