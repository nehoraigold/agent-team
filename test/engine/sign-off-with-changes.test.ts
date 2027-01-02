import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LOST, type RunOutcome } from "../../src/engine/run-outcome.ts";
import type { Team } from "../../src/team/team.ts";
import { BOT, OWNER } from "../support/engine.ts";
import { GatedIssue } from "../support/gated-issue.ts";
import { teamFor, teamWithPlanGate } from "../support/team.ts";

/** A gated stage in one kind of repo, and the stage after it. */
interface Gated {
  readonly name: string;
  readonly team: Team;
  readonly role: string;
  readonly next: string;
  readonly signedOff: string;
  readonly withChanges: string;
}

const gated = (name: string, team: Team, role: string, next: string, stage: string): Gated => ({
  name,
  team,
  role,
  next,
  signedOff: `gate: ${stage} signed off`,
  withChanges: `gate: ${stage} signed off with changes`,
});

const STOPPED: RunOutcome = { step: "failure", started: true };
const APPROVED_WITH_CHANGES = "Approved\nMake it smaller.";

describe("A sign-off with changes, through the run that applies it (#25)", async () => {
  const bothGates = await teamWithPlanGate("app", "always");
  const design = gated("the design gate", await teamFor("app"), "designer", "architect", "design");
  const planAlways = gated(
    "tech-plan: always",
    await teamWithPlanGate("backend", "always"),
    "architect",
    "qa",
    "tech plan",
  );
  const planFlagged = gated("tech-plan: when-flagged", await teamFor("backend"), "architect", "qa", "tech plan");
  const always = [design, planAlways];
  const everyMode = [...always, planFlagged];

  const inEach = (gates: readonly Gated[], name: string, test: (gate: Gated) => Promise<void>) => {
    for (const gate of gates) it(`${name} (${gate.name})`, () => test(gate));
  };

  describe("the handoff", () => {
    inEach(everyMode, "AC-1: the next stage starts without asking the owner again", async (gate) => {
      const issue = await signedWithChanges(gate);
      await claimAndHandOff(issue, gate);
      await assertPasses(issue, gate);
    });

    it("AC-2: the developer passes two gates, each signed off with changes", async () => {
      const issue = await GatedIssue.create(bothGates, "designer: to do");
      for (const [role, next] of [
        ["designer", "architect"],
        ["architect", "qa"],
      ] as const) {
        await ask(issue, role);
        await issue.ownerSays(APPROVED_WITH_CHANGES);
        await claimAndHandOff(issue, { role, next });
      }
      await claimAndHandOff(issue, { role: "qa", next: "developer" });
      await assertPasses(issue, { next: "developer" });
    });
  });

  describe("unfinished runs", () => {
    inEach(everyMode, "AC-3: a retry keeps the sign-off, through its handoff", async (gate) => {
      const issue = await signedWithChanges(gate);
      await unfinishedRun(issue, gate, STOPPED);
      await claim(issue, gate);
      assert.ok(issue.labels.includes(gate.withChanges));
      await issue.agentSets(`${gate.next}: to do`);
      await assertPasses(issue, gate);
    });

    const endings: [string, RunOutcome[]][] = [
      ["two counted runs in a row", [STOPPED, STOPPED]],
      ["a cancelled run", [{ step: "cancelled", started: true }]],
      ["a lost run", [LOST]],
      ["the turn limit", [{ step: "failure", started: true, result: { subtype: "error_max_turns", isError: true } }]],
    ];
    for (const [ending, outcomes] of endings)
      inEach(always, `AC-4: the sign-off survives ${ending}`, async (gate) => {
        const issue = await signedWithChanges(gate);
        for (const outcome of outcomes) await unfinishedRun(issue, gate, outcome);
        await claimAndHandOff(issue, gate);
        await assertPasses(issue, gate);
      });

    inEach(always, "AC-4: the sign-off survives the agent giving the issue back", async (gate) => {
      const issue = await signedWithChanges(gate);
      await claim(issue, gate);
      issue.setDependencyOpen(true);
      await issue.agentSets(`${gate.role}: backlog`, "Needs the other issue first.");
      assert.equal(await issue.claim(gate.role), false);
      issue.setDependencyOpen(false);
      await issue.sweepDependencies();
      await claimAndHandOff(issue, gate);
      await assertPasses(issue, gate);
    });

    inEach(always, "AC-5: a run that failed after its handoff leaves the issue with the next role", async (gate) => {
      const issue = await signedWithChanges(gate);
      await claimAndHandOff(issue, gate);
      assert.equal(await issue.runEnds(gate.role, STOPPED), true);
      assert.ok(issue.labels.includes(`${gate.next}: to do`));
      await assertPasses(issue, gate);
    });

    for (const pause of ["on hold", "blocked"] as const)
      inEach(always, `AC-6: the sign-off survives ${pause}`, async (gate) => {
        const issue = await signedWithChanges(gate);
        await claim(issue, gate);
        if (pause === "on hold") await issue.agentSets("on hold", "The owner said to wait.");
        else await issue.agentSets(`${gate.role}: blocked`);
        await issue.ownerSets(`${gate.role}: to do`);
        await claimAndHandOff(issue, gate);
        await assertPasses(issue, gate);
      });
  });

  describe("a question while applying the changes", () => {
    inEach(everyMode, "AC-7: it makes the gate wait, even if the owner moves the issue on", async (gate) => {
      const issue = await signedWithChanges(gate);
      await ask(issue, gate.role);
      await issue.ownerSets(`${gate.next}: to do`);
      assert.ok(issue.labels.includes(gate.withChanges));
      await assertSentBack(issue, gate);
    });

    inEach(everyMode, "AC-8: an answer that isn't a sign-off doesn't restore it", async (gate) => {
      const issue = await signedWithChanges(gate);
      await ask(issue, gate.role);
      await issue.ownerSays("Use a list instead.");
      await claimAndHandOff(issue, gate);
      await assertSentBack(issue, gate);
    });

    inEach(always, 'AC-9: "approved" moves the issue on, and the next stage starts', async (gate) => {
      const issue = await signedWithChanges(gate);
      await ask(issue, gate.role);
      await issue.ownerSays("approved");
      assert.ok(issue.labels.includes(`${gate.next}: to do`));
      await assertPasses(issue, gate);
    });

    inEach(always, "AC-9: another sign-off with changes starts a round that survives a retry", async (gate) => {
      const issue = await signedWithChanges(gate);
      await ask(issue, gate.role);
      await issue.ownerSays("Approved\nUse a list.");
      await unfinishedRun(issue, gate, STOPPED);
      await claimAndHandOff(issue, gate);
      await assertPasses(issue, gate);
    });

    inEach(always, "AC-10: at the limit of unfinished runs, only a new sign-off restores it", async (gate) => {
      for (const [reply, assertOutcome] of [
        ["Go on.", assertSentBack],
        ["Approved\nGo on.", assertPasses],
      ] as const) {
        const issue = await signedWithChanges(gate);
        for (const outcome of [STOPPED, STOPPED, STOPPED]) await unfinishedRun(issue, gate, outcome);
        assert.ok(issue.labels.includes(`${gate.role}: asking owner`));
        await issue.ownerSays(reply);
        await claimAndHandOff(issue, gate);
        await assertOutcome(issue, gate);
      }
    });
  });

  describe("a new round after the handoff", () => {
    inEach(everyMode, "AC-11: it drops the old sign-off and needs a new one", async (gate) => {
      const issue = await signedWithChanges(gate);
      await claimAndHandOff(issue, gate);
      await ownerSendsBack(issue, gate);
      await claim(issue, gate);
      assert.ok(!issue.labels.includes(gate.withChanges));
      await issue.agentSets(`${gate.next}: to do`);
      await assertSentBack(issue, gate);
    });

    inEach(everyMode, "AC-12: it needs a new one even when both rounds were retried", async (gate) => {
      const issue = await signedWithChanges(gate);
      await unfinishedRun(issue, gate, STOPPED);
      await claimAndHandOff(issue, gate);
      await ownerSendsBack(issue, gate);
      await unfinishedRun(issue, gate, STOPPED);
      await claimAndHandOff(issue, gate);
      await assertSentBack(issue, gate);
    });
  });

  describe("no valid sign-off", () => {
    inEach(always, "AC-13: a retried round without a sign-off is sent back", async (gate) => {
      const issue = await GatedIssue.create(gate.team, `${gate.role}: to do`);
      await unfinishedRun(issue, gate, STOPPED);
      await claimAndHandOff(issue, gate);
      await assertSentBack(issue, gate);
    });

    for (const kind of ["signedOff", "withChanges"] as const) {
      const label = kind === "signedOff" ? "sign-off" : "sign-off with changes";

      inEach(everyMode, `AC-14: an agent's ${label} before the claim doesn't count`, async (gate) => {
        const issue = await answeredWithoutSignOff(gate);
        await issue.addLabel(gate[kind], BOT);
        await claimAndHandOff(issue, gate);
        await assertSentBack(issue, gate);
      });

      inEach(everyMode, `AC-14: an agent's ${label} during a round that is retried doesn't count`, async (gate) => {
        const issue = await answeredWithoutSignOff(gate);
        await claim(issue, gate);
        await issue.addLabel(gate[kind], BOT);
        await issue.runEnds(gate.role, STOPPED);
        await claimAndHandOff(issue, gate);
        await assertSentBack(issue, gate);
      });

      inEach(everyMode, `AC-14: an agent's ${label} just before the handoff doesn't count`, async (gate) => {
        const issue = await answeredWithoutSignOff(gate);
        await claim(issue, gate);
        await issue.addLabel(gate[kind], BOT);
        await issue.agentSets(`${gate.next}: to do`);
        await assertSentBack(issue, gate);
      });
    }

    inEach(always, "AC-15: an agent that removes the sign-off revokes it, before the claim", async (gate) => {
      const issue = await signedWithChanges(gate);
      await issue.removeLabel(gate.withChanges, BOT);
      await claimAndHandOff(issue, gate);
      await assertSentBack(issue, gate);
    });

    inEach(always, "AC-15: an agent that removes the sign-off revokes it, while applying it", async (gate) => {
      const issue = await signedWithChanges(gate);
      await claim(issue, gate);
      await issue.removeLabel(gate.withChanges, BOT);
      await issue.agentSets(`${gate.next}: to do`);
      await assertSentBack(issue, gate);
    });

    it("AC-16: a signed design doesn't cover the tech plan, so the issue goes back to the architect", async () => {
      const issue = await GatedIssue.create(bothGates, "designer: to do");
      await ask(issue, "designer");
      await issue.ownerSays(APPROVED_WITH_CHANGES);
      await claimAndHandOff(issue, { role: "designer", next: "architect" });
      await claimAndHandOff(issue, { role: "architect", next: "qa" });
      await assertSentBack(issue, { role: "architect", next: "qa" });
    });
  });

  describe("edge cases", () => {
    inEach([design, planFlagged], "AC-17: dropping an earlier round's sign-off keeps the new one", async (gate) => {
      const issue = await GatedIssue.create(gate.team, `${gate.role}: to do`);
      await claim(issue, gate);
      await issue.addLabel(gate.signedOff, OWNER);
      await issue.agentSets(`${gate.role}: asking owner`);
      await issue.ownerSays(APPROVED_WITH_CHANGES);
      assert.ok(issue.labels.includes(gate.signedOff));
      await claim(issue, gate);
      assert.ok(!issue.labels.includes(gate.signedOff));
      await issue.agentSets(`${gate.next}: to do`);
      await assertPasses(issue, gate);
    });

    inEach([design], "AC-18: more comments from the owner don't disturb the sign-off", async (gate) => {
      const issue = await signedWithChanges(gate);
      assert.equal(await issue.ownerSays("And blue."), false);
      await claim(issue, gate);
      assert.equal(await issue.ownerSays("And blue."), false);
      assert.ok(issue.labels.includes(gate.withChanges));
      await issue.agentSets(`${gate.next}: to do`);
      await assertPasses(issue, gate);
    });
  });
});

/** The role asked for sign-off and the owner approved with changes, so the issue is back in the role's to do. */
async function signedWithChanges({ team, role, withChanges }: Gated): Promise<GatedIssue> {
  const issue = await GatedIssue.create(team, `${role}: to do`);
  await ask(issue, role);
  await issue.ownerSays(APPROVED_WITH_CHANGES);
  assert.deepEqual(issue.labels, [withChanges, `${role}: to do`]);
  return issue;
}

async function answeredWithoutSignOff({ team, role }: Gated): Promise<GatedIssue> {
  const issue = await GatedIssue.create(team, `${role}: to do`);
  await ask(issue, role);
  await issue.ownerSays("Try a list.");
  return issue;
}

async function claim(issue: GatedIssue, { role }: Pick<Gated, "role">): Promise<void> {
  assert.equal(await issue.claim(role), true);
}

async function ask(issue: GatedIssue, role: string): Promise<void> {
  await claim(issue, { role });
  await issue.agentSets(`${role}: asking owner`);
}

async function claimAndHandOff(issue: GatedIssue, { role, next }: Pick<Gated, "role" | "next">): Promise<void> {
  await claim(issue, { role });
  await issue.agentSets(`${next}: to do`);
}

async function unfinishedRun(issue: GatedIssue, { role }: Gated, outcome: RunOutcome): Promise<void> {
  await claim(issue, { role });
  assert.equal(await issue.runEnds(role, outcome), false);
}

async function ownerSendsBack(issue: GatedIssue, { role }: Gated): Promise<void> {
  await issue.ownerSets("on hold");
  await issue.ownerSets(`${role}: to do`);
}

/** The next stage takes the issue, and the automation says nothing. */
async function assertPasses(issue: GatedIssue, { next }: Pick<Gated, "next">): Promise<void> {
  const before = issue.comments.length;
  assert.equal(await issue.claim(next), true);
  assert.ok(issue.labels.includes(`${next}: working`));
  assert.deepEqual(issue.comments.slice(before), []);
}

/** The next stage doesn't take the issue: it goes back to the gated role, and the owner is asked once. */
async function assertSentBack(issue: GatedIssue, { role, next }: Pick<Gated, "role" | "next">): Promise<void> {
  const before = issue.comments.length;
  assert.equal(await issue.claim(next), false);
  assert.ok(issue.labels.includes(`${role}: asking owner`));
  const added = issue.comments.slice(before);
  assert.equal(added.length, 1);
  assert.match(added[0]!, /^\*\*\[Automation\] Needs human:\*\* Do you approve the latest/);
}
