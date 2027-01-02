import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TransitionRule } from "../src/catalog/catalog.ts";
import { TransitionPolicy } from "../src/status/transition-policy.ts";
import { parseStatus, type Status } from "../src/status/status.ts";
import { assertGolden } from "./support/golden.ts";
import { CONFIGS, teamFor } from "./support/team.ts";
import { transitionSpace, type Move } from "../src/status/transition-space.ts";
import { describeAllowed } from "./support/transition-space.ts";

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

    it("files every new issue in pm: to do, except one the sweep finds an open PR for (#101)", () =>
      assert.deepEqual(
        [...new Set(where((m) => m.from === "none" && m.to !== "pm: to do"))],
        ["none → in review (engine)"],
      ));

    it("sends to backlog only by the engine from to do, or by the stage's own agent with a reason and a dependency", () => {
      const own = (m: Move) => role(m.from) === role(m.to);
      const byEngine = (m: Move) => m.actor === "engine" && state(m.from) === "to do";
      const byAgent = (m: Move) =>
        m.actor === "agent" && state(m.from) === "working" && m.requires.join() === "reason,open dependency";
      assert.deepEqual(
        where((m) => state(m.to) === "backlog" && !(own(m) && (byEngine(m) || byAgent(m)))),
        [],
      );
    });

    it("takes an issue out of backlog only by the engine, or when the owner or an agent stops it", () =>
      assert.deepEqual(
        where(
          (m) => state(m.from) === "backlog" && m.actor !== "engine" && state(m.to) !== "blocked" && m.to !== "on hold",
        ),
        [],
      ));

    it("gives triage no backlog, because it ignores dependencies", () =>
      assert.ok(!space.some((m) => m.to === "pm: backlog" || m.from === "pm: backlog")));

    it("hands off only to a stage the current one may hand to, and only to its to do", () => {
      const handoffs = allowed.filter((m) => m.from.endsWith(": working") && role(m.to) && role(m.to) !== role(m.from));
      for (const move of handoffs) {
        assert.ok(team.nextHandles(role(move.from)!).includes(role(move.to)!), `${move.from} → ${move.to}`);
        assert.ok(["to do", "blocked"].includes(state(move.to)!), `${move.from} → ${move.to}`);
      }
    });

    const isGated = (label: string) => team.gateMode(team.stageOf(role(label)!)!) !== "off";
    const gatedBefore = (from: string, to: string) =>
      isGated(to) && team.stagesBefore(team.stageOf(role(from)!)!).includes(team.stageOf(role(to)!)!);

    // After the issue's PR closed without merging, the automation asks the owner what next (#100).
    const asksAfterClosedPr = (m: { from: string; to: string; actor: string }) =>
      m.from === "in review" && m.to === "pm: asking owner" && m.actor === "engine";

    it("lets the engine move work between roles only back to a skipped gate, or to the PM after a closed PR", () =>
      assert.deepEqual(
        where(
          (m) =>
            m.actor === "engine" &&
            m.from !== "none" &&
            m.to !== "in review" &&
            role(m.from) !== role(m.to) &&
            !asksAfterClosedPr(m) &&
            !(state(m.from) === "to do" && state(m.to) === "asking owner" && gatedBefore(m.from, m.to)),
        ),
        [],
      ));

    it("lets resume move work to another role only when the owner signs off a gated stage", () =>
      assert.deepEqual(
        where(
          (m) =>
            m.actor === "resume" &&
            m.from !== "none" &&
            role(m.from) !== role(m.to) &&
            !(state(m.from) === "asking owner" && isGated(m.from) && state(m.to) === "to do"),
        ),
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

    it("lets an agent file a new issue only for triage, in pm: to do", () =>
      assert.deepEqual(
        where((m) => m.from === "none" && m.actor === "agent" && m.to !== "pm: to do"),
        [],
      ));

    it("lets only the owner clear blocked or move an issue out of on hold", () => {
      assert.deepEqual(
        where((m) => m.actor !== "owner" && state(m.from) === "blocked" && state(m.to) !== "blocked"),
        [],
      );
      assert.deepEqual(
        where((m) => m.actor !== "owner" && m.from === "on hold"),
        [],
      );
    });

    it("lets an agent put an issue on hold only from its own work, and only with a reason", () =>
      assert.deepEqual(
        where(
          (m) =>
            m.actor !== "owner" &&
            m.to === "on hold" &&
            !(m.actor === "agent" && state(m.from) === "working" && m.requires.join() === "reason"),
        ),
        [],
      ));

    it("sends to review only from the builder's work, or by the engine when a waiting issue already has a PR", () =>
      assert.deepEqual(
        where(
          (m) =>
            m.to === "in review" &&
            !["developer: working", "platform: working"].includes(m.from) &&
            m.actor !== "owner" &&
            !(m.actor === "engine" && (m.from === "none" || ["to do", "backlog"].includes(state(m.from)!))),
        ),
        [],
      ));

    it("lets only the owner take an issue out of review, except to ask them after a closed PR", () =>
      assert.deepEqual(
        where((m) => m.from === "in review" && m.actor !== "owner" && !asksAfterClosedPr(m)),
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
    assert.deepEqual(policy.check(status("pm: working"), status("architect: to do"), "agent"), {
      allowed: true,
      requires: [],
    }));

  it("allows a rule open to any actor", () =>
    assert.deepEqual(policy.check(undefined, status("pm: to do"), "resume"), { allowed: true, requires: [] }));

  it("applies the rule that requires least where several allow a move, in any order", () => {
    const move: TransitionRule = { from: "qa: working", to: "qa: to do", by: ["agent"] };
    const strict: TransitionRule = { ...move, requires: ["reason", "open dependency"] };
    const lenient: TransitionRule = { ...move, requires: ["reason"] };
    const orders = [
      [strict, lenient],
      [lenient, strict],
    ];
    for (const rules of orders) {
      const verdict = new TransitionPolicy(team, rules).check(status("qa: working"), status("qa: to do"), "agent");
      assert.deepEqual(verdict, { allowed: true, requires: ["reason"] });
    }
  });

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
