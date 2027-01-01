import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CatalogError, Team } from "../src/team/team.ts";
import { realCatalog, teamFor } from "./support/team.ts";

const handles = (team: Team) => team.stageRoles.map((role) => role.handle);

describe("Team", () => {
  it("includes the design stage when the repo switches it on", async () => {
    assert.deepEqual(handles(await teamFor("app")), ["pm", "designer", "architect", "qa", "developer", "platform"]);
  });

  it("leaves optional stages out when the repo switches them off or says nothing", async () => {
    for (const name of ["backend", "minimal"] as const) {
      assert.deepEqual(handles(await teamFor(name)), ["pm", "architect", "qa", "developer", "platform"]);
    }
  });

  it("has only active roles review", async () => {
    assert.deepEqual(
      (await teamFor("app")).reviewers.map((role) => role.handle),
      ["designer", "architect", "qa"],
    );
    assert.deepEqual(
      (await teamFor("backend")).reviewers.map((role) => role.handle),
      ["architect", "qa"],
    );
  });

  it("gates design always, and the tech plan only as the config says", async () => {
    const gated = (team: Team) => team.gatedStages.map((stage) => stage.id);
    assert.deepEqual(gated(await teamFor("app")), ["design"]);
    assert.deepEqual(gated(await teamFor("backend")), ["tech-plan"]);
    assert.deepEqual(gated(await teamFor("minimal")), []);
    assert.deepEqual(gated(await withGate("always")), ["tech-plan"]);
    assert.deepEqual(gated(await withGate("off")), []);
  });

  it("hands off only to active stages", async () => {
    const app = await teamFor("app");
    const backend = await teamFor("backend");
    assert.deepEqual(app.nextHandles("pm"), ["designer", "architect", "developer"]);
    assert.deepEqual(backend.nextHandles("pm"), ["architect", "developer"]);
    assert.deepEqual(backend.nextHandles("developer"), ["platform"]);
    assert.deepEqual(backend.nextHandles("platform"), []);
    assert.deepEqual(backend.nextHandles("designer"), []);
    assert.deepEqual(backend.nextHandles("coordinator"), []);
  });

  it("finds a stage by its role's handle", async () => {
    const backend = await teamFor("backend");
    assert.equal(backend.stageOf("architect")?.id, "tech-plan");
    assert.equal(backend.stageOf("designer"), undefined);
  });

  it("reports a stage whose role isn't in the catalog", async () => {
    const catalog = await realCatalog();
    const broken = { ...catalog, roles: catalog.roles.filter((role) => role.handle !== "pm") };
    assert.throws(() => new Team(broken, { version: 1 }).stageRoles, CatalogError);
  });
});

async function withGate(mode: "off" | "when-flagged" | "always"): Promise<Team> {
  return new Team(await realCatalog(), { version: 1, gates: { "tech-plan": mode } });
}
