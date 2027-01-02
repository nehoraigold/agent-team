import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { ROOT, realCatalog } from "./support/team.ts";

// WORKFLOW.md draws the status moves and a PR's review for its readers. catalog/ stays the source, so a rule
// that is added, removed or renamed there must show up in the drawing.
const catalog = await realCatalog();
const [issueDiagram, prDiagram] = [
  ...(await readFile(join(ROOT, "WORKFLOW.md"), "utf8")).matchAll(/```mermaid\n(.*?)```/gs),
].map((match) => match[1]!);

/** What each box says, by the name its arrows use. */
const boxes = (diagram: string): Map<string, string> =>
  new Map([...diagram.matchAll(/state "([^"]+)" as (\w+)/g)].map(([, text, name]) => [name!, text!]));

/** Each arrow as "from > to". The end of an issue's life isn't a status move, so arrows to it are left out. */
function arrows(diagram: string): string[] {
  const text = boxes(diagram).set("[*]", "none");
  return [...diagram.matchAll(/^\s*(\S+) --> (\S+) :/gm)]
    .filter(([, , to]) => to !== "[*]")
    .map(([, from, to]) => `${text.get(from!)} > ${text.get(to!)}`);
}

/** A pattern from transitions.yml as the drawing says it: without its role, unless that's the next one. */
const drawn = (pattern: string): string =>
  pattern === "*" ? "any status" : pattern.replace("‹next›", "next role").replace(/^(?!next role)[^:]+: /, "");

it("WORKFLOW.md's issue diagram has exactly the moves in catalog/transitions.yml", () => {
  const rules = new Set(catalog.transitions.map(({ from, to }) => `${drawn(from)} > ${drawn(to)}`));
  // An "any status" arrow already covers the same move from one status.
  const needed = [...rules].filter((rule) => {
    const fromAny = rule.replace(/^.* > /, "any status > ");
    return rule === fromAny || !rules.has(fromAny);
  });
  assert.deepEqual(arrows(issueDiagram!).sort(), needed.sort());
});

it("WORKFLOW.md's PR diagram names only review labels that exist", () => {
  const named = [...boxes(prDiagram!).values()].filter((text) => text.startsWith("review: "));
  const labels = Object.keys(catalog.labels.reviews.values).map((value) => `review: ${value}`);
  assert.ok(named.length > 0);
  for (const label of named) assert.ok(labels.includes(label), label);
});
