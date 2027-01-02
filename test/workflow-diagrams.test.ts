import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { ROOT, realCatalog } from "./support/team.ts";

// WORKFLOW.md draws the pipeline, the status moves and a PR's review for its readers. catalog/ stays the source,
// so a stage or a move that is added, removed or renamed there must show up in the drawings.
const catalog = await realCatalog();
const diagrams = [...(await readFile(join(ROOT, "WORKFLOW.md"), "utf8")).matchAll(/```mermaid\n(.*?)```/gs)].map(
  (match) => match[1]!,
);
const states = diagrams.filter((diagram) => diagram.startsWith("stateDiagram-v2"));
const isPr = (diagram: string): boolean => diagram.includes('"reviewers running"');

/** What each box says, by the name its arrows use. A box with no text of its own shows its name. */
const boxes = (diagram: string): Map<string, string> =>
  new Map([...diagram.matchAll(/state "([^"]+)" as (\w+)/g)].map(([, text, name]) => [name!, text!]));

/** The two ends of every arrow. One this can't read fails, so no arrow escapes the comparison. */
function arrows(diagram: string): [from: string, to: string][] {
  return diagram
    .split("\n")
    .filter((line) => line.includes("--"))
    .map((line) => {
      const ends = /^\s*(\[\*\]|\w+)\S* (?:-- "[^"]*" )?--> (\[\*\]|\w+)(?:\(\[[^\]]*\]\))?(?: : .*)?$/.exec(line);
      assert.ok(ends, `unreadable arrow: ${line}`);
      return [ends[1]!, ends[2]!];
    });
}

/** Each status move as "from > to". The end of an issue's life isn't one, so arrows to it are left out. */
function moves(diagram: string): string[] {
  const text = boxes(diagram).set("[*]", "none");
  const said = (name: string): string => text.get(name) ?? name;
  return arrows(diagram)
    .filter(([, to]) => to !== "[*]")
    .map(([from, to]) => `${said(from)} > ${said(to)}`);
}

/** A pattern from transitions.yml as the drawings say it: without its role, unless that's the next one. */
const drawn = (pattern: string): string =>
  pattern === "*" ? "any status" : pattern.replace("‹next›", "next role").replace(/^(?!next role)[^:]+: /, "");

it("WORKFLOW.md's status diagrams have exactly the moves in catalog/transitions.yml", () => {
  // A move back to an earlier role's gate is drawn from that role's side, so it starts at the next role.
  const start = (from: string, to: string): string => (to.startsWith("‹gate›") ? from.replace("‹r›", "‹next›") : from);
  const rules = new Set(catalog.transitions.map(({ from, to }) => `${drawn(start(from, to))} > ${drawn(to)}`));
  // An "any status" arrow already covers the same move from one status.
  const needed = [...rules].filter((rule) => {
    const fromAny = rule.replace(/^.* > /, "any status > ");
    return rule === fromAny || !rules.has(fromAny);
  });
  const shown = new Set(states.filter((diagram) => !isPr(diagram)).flatMap(moves));
  assert.deepEqual([...shown].sort(), needed.sort());
});

it("WORKFLOW.md's pipeline diagram has exactly the handoffs in catalog/stages.yml", () => {
  const handle = (roleId: string): string => catalog.roles.find((role) => role.id === roleId)!.handle;
  const roleOf = new Map(catalog.stages.map((stage) => [stage.id, handle(stage.roleId)]));
  const handoffs = catalog.stages.flatMap((stage) =>
    stage.next.map((next) => `${roleOf.get(stage.id)} > ${roleOf.get(next)}`),
  );
  const pipeline = diagrams.find((diagram) => diagram.startsWith("flowchart"))!;
  const handles = new Set(roleOf.values());
  const shown = arrows(pipeline)
    .filter(([from, to]) => handles.has(from) && handles.has(to))
    .map(([from, to]) => `${from} > ${to}`);
  assert.deepEqual(shown.sort(), handoffs.sort());
});

it("WORKFLOW.md's PR diagrams name only review labels that exist", () => {
  const named = states.filter(isPr).flatMap((diagram) => [...boxes(diagram).values()]);
  const labels = Object.keys(catalog.labels.reviews.values).map((value) => `review: ${value}`);
  const shown = named.filter((text) => text.startsWith("review: "));
  assert.ok(shown.length > 0);
  for (const label of shown) assert.ok(labels.includes(label), label);
});
