import { stringify } from "yaml";
import type { Role } from "../catalog/catalog.ts";
import type { Team } from "../team/team.ts";

/** What an agent needs to know about the team, generated for its run from the catalog and the repo's config. */
export interface TeamFacts {
  readonly role: string;
  /** How the agent's comments start: **[<header>] <kind>:** */
  readonly header: string;
  /** The only kinds of comment the agent posts. */
  readonly comments: readonly { readonly kind: string; readonly when: string }[];
}

export function teamFacts(team: Team, role: Role): TeamFacts {
  const mine = team.catalog.comments.filter(({ by }) => by.includes("any") || by.includes(role.id));
  return { role: role.title, header: role.header, comments: mine.map(({ kind, when }) => ({ kind, when })) };
}

const HEADER =
  "# Generated for this run by agent-team at its pinned commit, from its catalog and this repo's config.\n" +
  "# The facts WORKFLOW.md points to. They win over any other copy.\n";

/** team.yml, as the agent reads it. */
export function teamYaml(team: Team, role: Role): string {
  return HEADER + stringify(teamFacts(team, role), { lineWidth: 0 });
}
