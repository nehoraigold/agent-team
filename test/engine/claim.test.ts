import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Claim } from "../../src/engine/claim.ts";
import { Gates } from "../../src/engine/gates.ts";
import { FakeGitHub } from "../support/fake-github.ts";
import { BOT, OWNER, engineFor } from "../support/engine.ts";
import type { ConfigName } from "../support/team.ts";

async function claimIn(name: ConfigName, github: FakeGitHub, stageId: string, eventIssue?: number) {
  const { context, io, team } = await engineFor(name, github);
  const number = await new Claim(context, new Gates(context)).run(team.stageById(stageId)!, eventIssue);
  return { number, lines: io.lines };
}

describe("Claim", () => {
  it("takes the most urgent, then oldest, issue in the stage's to do and sets it working", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 3, labels: ["qa: to do", "P2"] })
      .addIssue({ number: 5, labels: ["qa: to do", "P1"] })
      .addIssue({ number: 4, labels: ["qa: to do", "P1"] })
      .addIssue({ number: 1, labels: ["architect: to do", "P0"] });
    const { number, lines } = await claimIn("backend", github, "test-plan");
    assert.equal(number, 4);
    assert.deepEqual(github.labelsOf(4), ["P1", "qa: working"]);
    assert.ok(lines.includes("Claimed issue #4 for test-plan."));
  });

  it("takes only the event's issue when there is one", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 3, labels: ["qa: to do", "P0"] })
      .addIssue({ number: 8, labels: ["qa: to do"] });
    assert.equal((await claimIn("backend", github, "test-plan", 8)).number, 8);
  });

  it("finds nothing when the event's issue isn't in the queue", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 3, labels: ["qa: to do"] })
      .addIssue({ number: 8, labels: ["qa: working"] });
    const { number, lines } = await claimIn("backend", github, "test-plan", 8);
    assert.equal(number, undefined);
    assert.deepEqual(lines, ['Nothing ready in "qa: to do".']);
  });

  it("sends an issue whose dependency is open, issue or PR, to backlog, and takes one whose dependencies closed", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 2, labels: ["qa: to do", "P0"], body: "Depends on: #9" })
      .addIssue({ number: 3, labels: ["qa: to do", "P0"], body: "Depends on: #20" })
      .addIssue({ number: 4, labels: ["qa: to do", "P1"], body: "Depends on: #7" })
      .addIssue({ number: 9, labels: ["developer: working"] })
      .addIssue({ number: 7, labels: [], open: false })
      .addPr({ number: 20 });
    const { number, lines } = await claimIn("backend", github, "test-plan");
    assert.equal(number, 4);
    assert.ok(lines.includes("#2 waits on #9.") && lines.includes("#3 waits on #20."));
    assert.deepEqual(
      [github.labelsOf(2), github.labelsOf(3)],
      [
        ["P0", "qa: backlog"],
        ["P0", "qa: backlog"],
      ],
    );
  });

  it("triages an issue whose dependencies are still open (#101)", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 2, labels: ["pm: to do"], body: "Depends on: #9" })
      .addIssue({ number: 9, labels: ["developer: working"] });
    assert.equal((await claimIn("backend", github, "triage")).number, 2);
  });

  it("leaves a new issue in to do while there's no room, and takes a less urgent one that has started (#101)", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 2, labels: ["architect: to do", "P2"] })
      .addIssue({ number: 3, labels: ["architect: to do", "P3"] })
      .record(3, { kind: "labeled", label: "architect: working" });
    for (const number of [4, 5, 6]) github.addIssue({ number, labels: ["architect: working"] });
    const { number, lines } = await claimIn("backend", github, "tech-plan");
    assert.equal(number, 3);
    assert.deepEqual(github.labelsOf(2), ["architect: to do", "P2"]);
    assert.ok(lines.includes("#2 waits for room: developer 0/5, tech-plan 4/3."));
  });

  it("plans no issue the team already has a PR for, but still builds one (#109)", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 2, labels: ["qa: to do"] })
      .addIssue({ number: 3, labels: ["developer: to do"] })
      .addPr({ number: 9, author: OWNER, closes: [2, 3] });
    const { number, lines } = await claimIn("backend", github, "test-plan");
    assert.equal(number, undefined);
    assert.ok(lines.includes("#2 already has PR #9."));
    assert.equal((await claimIn("backend", github, "develop")).number, 3);
  });

  it("builds no issue that has an open platform PR (#109)", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 3, labels: ["developer: to do"] })
      .addPr({ number: 9, author: OWNER, closes: [3], labels: ["area: platform"] });
    const { number, lines } = await claimIn("backend", github, "develop");
    assert.equal(number, undefined);
    assert.ok(lines.includes("#3 already has PR #9."));
  });

  it("skips an outsider's issue when the intake takes only the owner's, but takes the agents' own", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 2, labels: ["qa: to do", "P0"], author: "stranger" })
      .addIssue({ number: 3, labels: ["qa: to do", "P1"], author: BOT });
    const { number, lines } = await claimIn("backend", github, "test-plan");
    assert.equal(number, 3);
    assert.match(lines[0]!, /#2 is from stranger/);
  });

  it("takes an outsider's issue when the intake takes anyone's", async () => {
    const github = new FakeGitHub().addIssue({ number: 2, labels: ["qa: to do"], author: "stranger" });
    assert.equal((await claimIn("app", github, "test-plan")).number, 2);
  });

  it("leaves the developer's queue alone at the open agent PR limit, counting only agent PRs", async () => {
    const github = new FakeGitHub().addIssue({ number: 1, labels: ["developer: to do"] });
    for (const number of [10, 11, 12]) github.addPr({ number });
    const { number, lines } = await claimIn("backend", github, "develop");
    assert.equal(number, undefined);
    assert.match(lines[0]!, /3 agent PRs are open, the limit is 3/);

    const belowLimit = new FakeGitHub().addIssue({ number: 1, labels: ["developer: to do"] });
    belowLimit.addPr({ number: 10 }).addPr({ number: 11 }).addPr({ number: 12, author: OWNER });
    assert.equal((await claimIn("backend", belowLimit, "develop")).number, 1);
  });

  it("sends an issue that skipped the design sign-off back to the designer, and takes the next", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 2, labels: ["architect: to do", "P0"] })
      .addIssue({ number: 3, labels: ["architect: to do", "P1"] })
      .record(2, { kind: "labeled", label: "designer: working" });
    const { number, lines } = await claimIn("app", github, "tech-plan");
    assert.equal(number, 3);
    assert.deepEqual(github.labelsOf(2), ["P0", "designer: asking owner"]);
    assert.match(
      github.commentsOn(2)[0]!,
      /^\*\*\[Automation\] Needs human:\*\* Do you approve the latest design above\?/,
    );
    assert.match(
      github.commentsOn(2)[0]!,
      /To continue, reply with "approved" on the first line, and any changes to apply on the lines below it\./,
    );
    assert.match(lines.join("\n"), /::warning::#2 reached tech-plan without the owner's design sign-off/);
  });

  it("takes an issue that passed its gate", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 2, labels: ["architect: to do"] })
      .record(2, { kind: "labeled", label: "designer: working" })
      .record(2, { kind: "labeled", label: "gate: design signed off", actor: OWNER });
    assert.equal((await claimIn("app", github, "tech-plan")).number, 2);
  });

  it("clears stale sign-offs when a gated stage starts a new round", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 2, labels: ["designer: to do", "gate: design signed off"] })
      .record(2, { kind: "labeled", label: "designer: working" });
    await claimIn("app", github, "design");
    assert.deepEqual(github.labelsOf(2), ["designer: working"]);
  });

  it("keeps a sign-off with changes the designer hasn't applied yet", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 2, labels: ["designer: to do", "gate: design signed off with changes"] })
      .record(2, { kind: "labeled", label: "designer: working" })
      .record(2, { kind: "labeled", label: "gate: design signed off with changes" });
    await claimIn("app", github, "design");
    assert.deepEqual(github.labelsOf(2), ["gate: design signed off with changes", "designer: working"]);
  });

  it("lets the architect take a design the designer revised after a sign-off with changes", async () => {
    // The owner signs off with changes, the designer applies them in its next round and hands off.
    const github = new FakeGitHub()
      .addIssue({ number: 2, labels: ["architect: to do", "gate: design signed off with changes"] })
      .record(2, { kind: "labeled", label: "designer: working" })
      .record(2, { kind: "labeled", label: "designer: asking owner" })
      .record(2, { kind: "labeled", label: "gate: design signed off with changes", actor: OWNER })
      .record(2, { kind: "labeled", label: "designer: to do" })
      .record(2, { kind: "labeled", label: "designer: working" })
      .record(2, { kind: "labeled", label: "architect: to do" });
    assert.equal((await claimIn("app", github, "tech-plan")).number, 2);
    assert.deepEqual(github.commentsOn(2), []);
  });

  it("drops a sign-off with changes from an earlier round", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 2, labels: ["designer: to do", "gate: design signed off with changes"] })
      .record(2, { kind: "labeled", label: "gate: design signed off with changes" })
      .record(2, { kind: "labeled", label: "designer: working" })
      .record(2, { kind: "labeled", label: "architect: to do" });
    await claimIn("app", github, "design");
    assert.deepEqual(github.labelsOf(2), ["designer: working"]);
  });

  it("checks no gate where none comes before the stage", async () => {
    const github = new FakeGitHub().addIssue({ number: 2, labels: ["pm: to do"] });
    assert.equal((await claimIn("app", github, "triage")).number, 2);
    assert.deepEqual(
      github.eventsOf(2).map((event) => event.label),
      ["pm: to do", "pm: working"],
    );
  });
});
