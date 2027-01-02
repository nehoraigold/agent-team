import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { parse } from "yaml";
import type { Actor } from "../../src/catalog/actors.ts";
import { teamFacts, teamYaml } from "../../src/engine/team-facts.ts";
import { transitionSpace } from "../../src/status/transition-space.ts";
import { Team } from "../../src/team/team.ts";
import { assertGolden } from "../support/golden.ts";
import { ROOT, teamFor } from "../support/team.ts";

describe("teamFacts", async () => {
  const app = await teamFor("app");

  // The app has every role, so these files show what each agent's team.yml tells it.
  for (const role of app.ciRoles)
    it(`matches the reviewed team.yml facts for the ${role.id}`, () =>
      assertGolden(`team.${role.id}.yml`, teamYaml(app, role)));

  it("writes team.yml that reads back as exactly its facts", () => {
    for (const role of app.ciRoles)
      assert.deepEqual(parse(teamYaml(app, role)), JSON.parse(JSON.stringify(teamFacts(app, role))), role.id);
  });

  it("gives the architect the tech plan's gate mode from the repo's config", async () => {
    const backend = await teamFor("backend");
    const architect = backend.ciRoles.find((role) => role.id === "architect")!;
    assert.equal(teamFacts(backend, architect).stage?.gate, "when-flagged");
  });

  it("lists the security engineer as a reviewer only where that review is on, so the architect covers it where it's off", () => {
    const architect = app.role("architect");
    const off = new Team(app.catalog, { ...app.config, reviews: { "security-engineer": false } });
    assert.ok(teamFacts(app, architect).reviewers.includes("security engineer"));
    assert.deepEqual(teamFacts(off, architect).reviewers, ["designer", "architect", "QA engineer"]);
  });
});

// A role file that tells an agent to run a move the rules refuse leaves the agent stuck mid-stage (review item
// A1). So every concrete set-status command in a role or skill must be a move its actor may make from one of its
// own statuses.
describe("set-status commands in role files and skills", async () => {
  const app = await teamFor("app");
  const moves = transitionSpace(app).filter((move) => move.allowed);
  const files: [string, string, Actor][] = [
    ...app.ciRoles.map((role): [string, string, Actor] => [`roles/${role.id}.md`, role.handle, "agent"]),
    [".claude/skills/platform/SKILL.md", "platform", "platform"],
  ];

  let found = 0;
  for (const [path, handle, actor] of files)
    it(`in ${path} are moves the ${actor} may make from a "${handle}:" status, with --reason where it's needed`, async () => {
      const text = await readFile(join(ROOT, path), "utf8");
      for (const [command, target, reason] of text.matchAll(/set-status <N> "([^"<]+)"( --reason)?/g)) {
        found++;
        const possible = moves.filter(
          (move) => move.actor === actor && move.to === target && move.from.startsWith(`${handle}: `),
        );
        assert.ok(possible.length > 0, `${path}: no rule lets the ${actor} move a "${handle}:" issue to "${target}"`);
        const needsReason = possible.every((move) => move.requires.includes("reason"));
        assert.ok(!needsReason || reason, `${path}: ${command} needs --reason`);
      }
    });

  it("find the commands they check", () => assert.ok(found >= 5, `found ${found}`));
});
