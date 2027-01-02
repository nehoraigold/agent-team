import type { Catalog, TransitionRule } from "../../src/catalog/catalog.ts";
import type { StatusDiagram } from "../../src/catalog/status-diagrams.ts";

/**
 * WORKFLOW.md's diagrams of what the catalog decides, drawn from it so they can't disagree with it.
 * The few arrows written here, such as a merge, are no status move and no stage's next, so no catalog entry has them.
 */
export const DIAGRAMS = {
  stage: (catalog: Catalog) => statusDiagram(catalog, "stage", ["in review --> [*] : PR merged"]),
  pipeline: pipelineDiagram,
  asking: (catalog: Catalog) => statusDiagram(catalog, "asking"),
  recovery: (catalog: Catalog) => statusDiagram(catalog, "recovery", ["any status --> [*] : issue closed"]),
} as const;

type DiagramName = keyof typeof DIAGRAMS;

const BLOCK = /(<!-- diagram (\w+): [^\n]* -->\n\n```mermaid\n).*?(```\n\n<!-- \/diagram -->)/gs;

/** The text with each marked diagram drawn again. */
export function redrawn(markdown: string, catalog: Catalog): string {
  return markdown.replace(BLOCK, (_, start: string, name: string, end: string) => {
    if (!(name in DIAGRAMS)) throw new Error(`No diagram is called "${name}".`);
    return `${start}${DIAGRAMS[name as DiagramName](catalog)}${end}`;
  });
}

export const drawnIn = (markdown: string): string[] => [...markdown.matchAll(BLOCK)].map((match) => match[2]!);

/** One of the flows an issue's status goes through. ends: how an issue's life ends, which no rule says. */
function statusDiagram({ transitions }: Catalog, name: StatusDiagram, ends: readonly string[] = []): string {
  const arrows = transitions
    .filter((rule) => rule.draw?.includes(name))
    .map((rule) => ({ from: fromBox(rule), to: box(rule.to), text: rule.text! }));
  const last = ends.map((end) => {
    const [, from, to, text] = /^(.+) --> (.+) : (.+)$/.exec(end)!;
    return { from: from!, to: to!, text: text! };
  });
  const all = [...arrows, ...last];
  const named = [...new Set(all.flatMap(({ from, to }) => [from, to]))].filter((text) => id(text) !== text);
  return lines([
    "stateDiagram-v2",
    "  direction LR",
    ...named.map((text) => `  state "${text}" as ${id(text)}`),
    "",
    ...all.map(({ from, to, text }) => `  ${id(from)} --> ${id(to)} : ${text}`),
  ]);
}

/** A move back to an earlier role's gate is drawn from that role's side, so it starts at the next role. */
const fromBox = ({ from, to }: TransitionRule): string =>
  to.startsWith("‹gate›") ? `next role: ${box(from)}` : box(from);

/** A pattern from transitions.yml without its role, unless that's the next one: the moves are every role's. */
function box(pattern: string): string {
  if (pattern === "none") return "[*]";
  if (pattern === "*") return "any status";
  return pattern.startsWith("‹next›") ? pattern.replace("‹next›", "next role") : pattern.replace(/^[^:]+: /, "");
}

const id = (text: string): string => (text === "[*]" ? text : text.replace(/\W+/g, "_"));

function pipelineDiagram({ roles, stages, transitions }: Catalog): string {
  const handleOf = (roleId: string) => roles.find((role) => role.id === roleId)!.handle;
  const handle = new Map(stages.map((stage) => [stage.id, handleOf(stage.roleId)]));
  const arrow = (from: string, to: string, text?: string) => `  ${from} ${text ? `-- "${text}" ` : ""}--> ${to}`;
  const opensPr = (name: string) =>
    transitions.some(({ from, to }) => from === `${name}: working` && to === "in review");
  return lines([
    "flowchart TD",
    arrow("owner([owner])", handle.get(stages[0]!.id)!, "files an issue"),
    ...stages.flatMap((stage) =>
      stage.next.map((next) => arrow(handle.get(stage.id)!, handle.get(next)!, stage.arrows[next])),
    ),
    ...[...handle.values()].filter(opensPr).map((name) => arrow(name, "pr([PR])")),
    arrow("pr", "merged([merged])", "the owner approves"),
  ]);
}

const lines = (all: readonly string[]): string => all.map((line) => `${line}\n`).join("");
