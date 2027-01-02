import { describe, it } from "node:test";
import { teamYaml } from "../../src/engine/team-facts.ts";
import { assertGolden } from "../support/golden.ts";
import { teamFor } from "../support/team.ts";

describe("teamFacts", async () => {
  const app = await teamFor("app");

  // The app has every role, so these files show what each agent's team.yml tells it.
  for (const role of app.ciRoles)
    it(`matches the reviewed team.yml facts for the ${role.id}`, () =>
      assertGolden(`team.${role.id}.yml`, teamYaml(app, role)));
});
