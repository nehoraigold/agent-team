import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Catalog } from "../src/catalog/catalog.ts";
import { LabelError, desiredLabels } from "../src/labels/desired-labels.ts";
import { Team } from "../src/team/team.ts";
import { assertGolden } from "./support/golden.ts";
import { CONFIGS, realCatalog, teamFor } from "./support/team.ts";

describe("desiredLabels", () => {
  for (const name of CONFIGS) {
    it(`matches the reviewed label list for the ${name} repo`, async () => {
      const lines = desiredLabels(await teamFor(name)).map((l) => `${l.name.padEnd(40)} #${l.color}  ${l.description}`);
      await assertGolden(`labels.${name}.txt`, lines.join("\n") + "\n");
    });

    it(`gives every label in the ${name} repo a unique name and a valid color`, async () => {
      const labels = desiredLabels(await teamFor(name));
      assert.equal(new Set(labels.map((label) => label.name.toLowerCase())).size, labels.length);
      for (const label of labels) assert.match(label.color, /^[0-9a-f]{6}$/, label.name);
      for (const label of labels) assert.ok(label.name.length <= 50, label.name);
    });
  }

  it("gives each type a color that no other label has (#45)", async () => {
    const labels = desiredLabels(await teamFor("app"));
    const types = labels.filter((label) => label.name.startsWith("type: "));
    assert.equal(types.length, 6);
    for (const type of types) {
      const same = labels.filter((label) => label.color === type.color).map((label) => label.name);
      assert.deepEqual(same, [type.name]);
    }
  });

  it("leaves out the security approval where that review is off (#10)", async () => {
    const { catalog } = await teamFor("minimal");
    const names = (team: Team) => desiredLabels(team).map((label) => label.name);
    const all = names(new Team(catalog, { version: 1 }));
    const off = names(new Team(catalog, { version: 1, reviews: { "security-engineer": false } }));
    assert.deepEqual(
      all.filter((name) => !off.includes(name)),
      ["review: security approved"],
    );
  });

  it("leaves out the designer's statuses, gate and review when design is off", async () => {
    const names = desiredLabels(await teamFor("backend")).map((label) => label.name);
    assert.deepEqual(
      names.filter((name) => name.includes("design")),
      [],
    );
  });

  const broken = async (change: (catalog: Catalog) => Catalog) =>
    desiredLabels(new Team(change(await realCatalog()), { version: 1 }));

  it("reports a state with no style", async () => {
    await assert.rejects(
      broken((c) => ({ ...c, labels: { ...c.labels, statuses: {} } })),
      new LabelError('catalog/labels.yml has no style for "to do".'),
    );
  });

  it("reports a placeholder with no value", async () => {
    const statuses = (c: Catalog) => ({ ...c.labels.statuses, backlog: { color: "000000", description: "{nope}" } });
    await assert.rejects(
      broken((c) => ({ ...c, labels: { ...c.labels, statuses: statuses(c) } })),
      new LabelError('No value for {nope} in the label "architect: backlog".'),
    );
  });

  it("reports a description over GitHub's 100 characters", async () => {
    const priorities = { P0: { color: "000000", description: "x".repeat(101) } };
    await assert.rejects(
      broken((c) => ({ ...c, labels: { ...c.labels, priorities } })),
      new LabelError('The description of "P0" is over 100 characters.'),
    );
  });
});
