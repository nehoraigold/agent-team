import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { Actor } from "../../src/catalog/catalog.ts";
import { teamYaml } from "../../src/engine/team-facts.ts";
import { transitionSpace } from "../../src/status/transition-space.ts";
import { assertGolden } from "../support/golden.ts";
import { ROOT, teamFor } from "../support/team.ts";

describe("teamFacts", async () => {
  const app = await teamFor("app");

  // The app has every role, so these files show what each agent's team.yml tells it.
  for (const role of app.ciRoles)
    it(`matches the reviewed team.yml facts for the ${role.id}`, () =>
      assertGolden(`team.${role.id}.yml`, teamYaml(app, role)));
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

  for (const [path, handle, actor] of files)
    it(`in ${path} are moves the ${actor} may make from a "${handle}:" status`, async () => {
      const text = await readFile(join(ROOT, path), "utf8");
      for (const [, target] of text.matchAll(/set-status <N> "([^"<]+)"/g)) {
        const possible = moves.some(
          (move) => move.actor === actor && move.to === target && move.from.startsWith(`${handle}: `),
        );
        assert.ok(possible, `${path}: no rule lets the ${actor} move a "${handle}:" issue to "${target}"`);
      }
    });
});
