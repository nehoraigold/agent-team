import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CatalogError, Team } from "../src/team/team.ts";
import { realCatalog, teamFor, teamWithPlanGate } from "./support/team.ts";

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
      ["designer", "architect", "qa", "security"],
    );
    assert.deepEqual(
      (await teamFor("backend")).reviewers.map((role) => role.handle),
      ["architect", "qa", "security"],
    );
  });

  it("can switch off only the security engineer's review, and keeps its routine (#10)", async () => {
    const { catalog } = await teamFor("backend");
    const reviewers = (on?: boolean) =>
      new Team(catalog, { version: 1, reviews: on === undefined ? {} : { "security-engineer": on } }).reviewers;
    for (const on of [undefined, true]) assert.ok(reviewers(on).some((role) => role.id === "security-engineer"));
    const off = new Team(catalog, { version: 1, reviews: { "security-engineer": false } });
    assert.deepEqual(
      off.reviewers.map((role) => role.handle),
      ["architect", "qa"],
    );
    assert.ok(off.ciRoles.some((role) => role.id === "security-engineer" && role.routine));
  });

  it("runs every reviewer in CI", async () => {
    const app = await teamFor("app");
    for (const role of app.reviewers) assert.ok(app.ciRoles.includes(role), role.id);
  });

  it("gates design always, and the tech plan only as the config says", async () => {
    const gated = (team: Team) => team.gatedStages.map((stage) => stage.id);
    assert.deepEqual(gated(await teamFor("app")), ["design"]);
    assert.deepEqual(gated(await teamFor("backend")), ["tech-plan"]);
    assert.deepEqual(gated(await teamFor("minimal")), []);
    assert.deepEqual(gated(await teamWithPlanGate("minimal", "always")), ["tech-plan"]);
    assert.deepEqual(gated(await teamWithPlanGate("minimal", "off")), []);
  });

  it("hands off only to active stages", async () => {
    const app = await teamFor("app");
    const backend = await teamFor("backend");
    assert.deepEqual(app.nextHandles("pm"), ["designer", "architect", "developer"]);
    assert.deepEqual(backend.nextHandles("pm"), ["architect", "developer"]);
    assert.deepEqual(backend.nextHandles("developer"), ["platform"]);
    assert.deepEqual(backend.nextHandles("platform"), []);
    assert.deepEqual(backend.nextHandles("designer"), []);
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
