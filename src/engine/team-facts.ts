import { stringify } from "yaml";
import type { Requirement, Role } from "../catalog/catalog.ts";
import { transitionSpace } from "../status/transition-space.ts";
import type { Team } from "../team/team.ts";

/** What set-status checks first, in the agent's words. */
const NEEDS: Readonly<Record<Requirement, string>> = {
  reason: '--reason "<why>"',
  "open dependency": "an open issue or PR in Depends on:",
};

/** What an agent needs to know about the team, generated for its run from the catalog and the repo's config. */
export interface TeamFacts {
  readonly role: string;
  /** How the agent's comments start: **[<header>] <kind>:** */
  readonly header: string;
  /** The only kinds of comment the agent posts. */
  readonly comments: readonly { readonly kind: string; readonly when: string }[];
  /** The stage the role works in this repo, if it has one. */
  readonly stage?: { readonly id: string; readonly queue: string };
  /** Every status change the agent may make, as "from → to": from its own statuses, or "none" for an issue it files. */
  readonly moves: readonly string[];
}

export function teamFacts(team: Team, role: Role): TeamFacts {
  const mine = team.catalog.comments.filter(({ by }) => by.includes("any") || by.includes(role.id));
  const stage = team.stages.find((candidate) => candidate.roleId === role.id);
  return {
    role: role.title,
    header: role.header,
    comments: mine.map(({ kind, when }) => ({ kind, when })),
    ...(stage && { stage: { id: stage.id, queue: `${role.handle}: to do` } }),
    moves: agentMoves(team, role),
  };
}

function agentMoves(team: Team, role: Role): string[] {
  const own = (from: string) => from === "none" || from.startsWith(`${role.handle}: `);
  return transitionSpace(team)
    .filter((move) => move.actor === "agent" && move.allowed && move.from !== move.to && own(move.from))
    .map(({ from, to, requires }) => {
      const needs = requires.map((requirement) => NEEDS[requirement]).join(" and ");
      return `${from} → ${to}${needs ? `  (needs ${needs})` : ""}`;
    });
}

const HEADER =
  "# Generated for this run by agent-team at its pinned commit, from its catalog and this repo's config.\n" +
  "# The facts WORKFLOW.md points to. They win over any other copy.\n";

/** team.yml, as the agent reads it. */
export function teamYaml(team: Team, role: Role): string {
  return HEADER + stringify(teamFacts(team, role), { lineWidth: 0 });
}
