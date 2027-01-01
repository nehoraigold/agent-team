import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TransitionPolicy } from "../src/status/transition-policy.ts";
import { parseStatus, type Status } from "../src/status/status.ts";
import { assertGolden } from "./support/golden.ts";
import { CONFIGS, teamFor } from "./support/team.ts";
import { describeAllowed, transitionSpace, type Move } from "./support/transition-space.ts";

const status = (label: string): Status => parseStatus(label)!;
const role = (label: string) => (label.includes(": ") ? label.split(": ")[0] : undefined);
const state = (label: string) => label.split(": ")[1];

for (const name of CONFIGS) {
  describe(`every possible move, ${name} repo`, async () => {
    const team = await teamFor(name);
    const space = transitionSpace(team);
    const allowed = space.filter((move) => move.allowed && move.from !== move.to);
    const where = (test: (move: Move) => boolean) =>
      allowed.filter(test).map((m) => `${m.from} → ${m.to} (${m.actor})`);

    it("matches the reviewed list of allowed moves", () =>
      assertGolden(`transitions.${name}.txt`, describeAllowed(space)));

    it("sends to backlog only from triage or a new issue", () =>
      assert.deepEqual(
        where((m) => state(m.to) === "backlog" && m.from !== "none" && m.from !== "pm: working"),
        [],
      ));

    it("hands off only to a stage the current one may hand to, and only to its to do", () => {
      const handoffs = allowed.filter((m) => m.from.endsWith(": working") && role(m.to) && role(m.to) !== role(m.from));
      for (const move of handoffs) {
        assert.ok(team.nextHandles(role(move.from)!).includes(role(move.to)!), `${move.from} → ${move.to}`);
        assert.ok(["to do", "backlog", "blocked"].includes(state(move.to)!), `${move.from} → ${move.to}`);
      }
    });

    it("never lets the engine or resume hand off or send to review", () =>
      assert.deepEqual(
        where((m) => ["engine", "resume"].includes(m.actor) && m.from !== "none" && role(m.from) !== role(m.to)),
        [],
      ));

    it("lets the platform engineer act only on its own stage", () =>
      assert.deepEqual(
        where(
          (m) =>
            m.actor === "platform" &&
            m.from !== "none" &&
            m.from !== "platform: working" &&
            m.from !== "platform: to do",
        ),
        [],
      ));

    it("lets only the owner clear blocked or touch on hold", () => {
      assert.deepEqual(
        where((m) => m.actor !== "owner" && state(m.from) === "blocked" && state(m.to) !== "blocked"),
        [],
      );
      assert.deepEqual(
        where((m) => m.actor !== "owner" && (m.from === "on hold" || m.to === "on hold")),
        [],
      );
    });

    it("sends to review only from the developer's or platform engineer's work", () =>
      assert.deepEqual(
        where(
          (m) =>
            m.to === "in review" &&
            !["developer: working", "platform: working"].includes(m.from) &&
            m.actor !== "owner",
        ),
        [],
      ));

    it("lets only the owner take an issue out of review", () =>
      assert.deepEqual(
        where((m) => m.from === "in review" && m.actor !== "owner"),
        [],
      ));

    it("reaches review from a new issue by normal work alone", () => {
      const normal = new Set(["engine", "agent", "resume"]);
      const reached = new Set(["none"]);
      for (let grew = true; grew;) {
        const before = reached.size;
        for (const m of allowed) if (normal.has(m.actor) && reached.has(m.from)) reached.add(m.to);
        grew = reached.size > before;
      }
      assert.ok(reached.has("in review"));
    });

    it("leaves no status a dead end", () => {
      const starts = new Set(allowed.map((move) => move.from));
      const dead = [...new Set(space.map((move) => move.to))].filter((to) => !starts.has(to));
      assert.deepEqual(dead, []);
    });
  });
}

describe("TransitionPolicy reasons", async () => {
  const team = await teamFor("backend");
  const policy = new TransitionPolicy(team, team.catalog.transitions);

  it("allows a handoff by an agent", () =>
    assert.deepEqual(policy.check(status("pm: working"), status("architect: to do"), "agent"), { allowed: true }));

  it("allows a rule open to any actor", () =>
    assert.deepEqual(policy.check(undefined, status("pm: to do"), "resume"), { allowed: true }));

  it("says no rule allows a skipped stage", () =>
    assert.deepEqual(policy.check(status("pm: working"), status("qa: to do"), "agent"), {
      allowed: false,
      reason: 'No rule allows a move from "pm: working" to "qa: to do".',
    }));

  it("says who may make a move the actor can't", () =>
    assert.deepEqual(policy.check(status("developer: blocked"), status("developer: to do"), "agent"), {
      allowed: false,
      reason: 'Only owner may move an issue from "developer: blocked" to "developer: to do", not agent.',
    }));

  it("names a missing status", () =>
    assert.deepEqual(policy.check(undefined, status("qa: working"), "engine"), {
      allowed: false,
      reason: 'No rule allows a move from no status to "qa: working".',
    }));
});
