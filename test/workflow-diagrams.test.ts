import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { STATUS_DIAGRAMS } from "../src/catalog/status-diagrams.ts";
import { DIAGRAMS, drawnIn, redrawn } from "./support/diagrams.ts";
import { ROOT, realCatalog } from "./support/team.ts";

// WORKFLOW.md draws the pipeline, the status moves and a PR's review for its readers. What the catalog decides is
// generated from it. A PR's review is decided in code, so its two diagrams are drawn by hand.
const WORKFLOW = join(ROOT, "WORKFLOW.md");
const catalog = await realCatalog();
const text = await readFile(WORKFLOW, "utf8");

describe("WORKFLOW.md's generated diagrams", () => {
  it("are what npm run golden draws from the catalog", async () => {
    const expected = redrawn(text, catalog);
    if (process.env.UPDATE_GOLDEN === "1") await writeFile(WORKFLOW, expected);
    else
      assert.equal(text, expected, "A diagram differs from the catalog. Run npm run golden; never edit one by hand.");
  });

  it("are all there, once each", () => assert.deepEqual(drawnIn(text).sort(), Object.keys(DIAGRAMS).sort()));

  it("follow a change to a rule, or to a stage's next", () => {
    const [first, ...rest] = catalog.transitions;
    const changed = { ...catalog, transitions: [{ ...first!, text: "a new text" }, ...rest] };
    assert.match(redrawn(text, changed), /\[\*\] --> to_do : a new text/);
    const stages = catalog.stages.map((stage) => (stage.id === "design" ? { ...stage, next: ["develop"] } : stage));
    assert.match(redrawn(text, { ...catalog, stages }), /designer --> developer/);
  });

  it("refuse a name nothing draws", () =>
    assert.throws(() => redrawn(text.replace("diagram asking:", "diagram askign:"), catalog), /No diagram is called/));
});

describe("catalog/transitions.yml", () => {
  it("says for every move where it's drawn and what its arrow says, or why it isn't drawn", () => {
    for (const { from, to, draw, text: arrow, undrawn: reason } of catalog.transitions) {
      const drawn = draw !== undefined && draw.length > 0 && Boolean(arrow) && reason === undefined;
      const left = draw === undefined && arrow === undefined && Boolean(reason);
      assert.ok(drawn || left, `${from} → ${to}`);
    }
  });

  it("draws only in diagrams that exist", () => {
    for (const { from, to, draw = [] } of catalog.transitions)
      for (const name of draw) assert.ok(STATUS_DIAGRAMS.includes(name), `${from} → ${to}: "${name}"`);
  });

  it("draws in stages.yml only arrows to a stage's own next", () => {
    for (const { id, next, arrows } of catalog.stages)
      for (const to of Object.keys(arrows)) assert.ok(next.includes(to), `${id} → ${to}`);
  });
});

it("WORKFLOW.md's PR diagrams name only review labels that exist", () => {
  const byHand = [...text.matchAll(/```mermaid\n(.*?)```/gs)].map((match) => match[1]!);
  const pr = byHand.filter((diagram) => diagram.includes('"reviewers running"'));
  const shown = pr.flatMap((diagram) => [...diagram.matchAll(/state "(review: [^"]+)"/g)].map((match) => match[1]!));
  const labels = Object.keys(catalog.labels.reviews.values).map((value) => `review: ${value}`);
  assert.ok(shown.length > 0);
  for (const label of shown) assert.ok(labels.includes(label), label);
});
