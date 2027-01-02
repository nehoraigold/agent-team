import { Document, YAMLMap, YAMLSeq } from "yaml";
import type { Requirement, Role } from "../catalog/catalog.ts";
import type { GateMode } from "../config/team-config.ts";
import { startsFromOwn, transitionSpace } from "../status/transition-space.ts";
import type { Team } from "../team/team.ts";

/** What each requirement in catalog/transitions.yml means to the agent: the legend for a move's needs. */
const NEEDS: Readonly<Record<Requirement, string>> = {
  reason: 'set-status requires --reason "<why>", which it posts on the issue',
  "open dependency": "set-status requires an open issue or PR in the Depends on: line",
};

/** A status change the agent may make with set-status. "none" is an issue it files. */
export interface AgentMove {
  readonly from: string;
  readonly to: string;
  /** Names from the needs legend. */
  readonly needs?: readonly Requirement[];
}

/** What an agent needs to know about the team, generated for its run from the catalog and the repo's config. */
export interface TeamFacts {
  /** The role's title, as label descriptions name it. */
  readonly title: string;
  /** How the agent's comments start: **[<header>] <kind>:** */
  readonly header: string;
  /** The only kinds of comment the agent posts. */
  readonly comments: readonly { readonly kind: string; readonly when: string }[];
  /**
   * The stage the role works in this repo, if it has one. gate: whether the owner signs it off before the next
   * stage starts. when-flagged means only if the role asked the owner anything at this stage.
   */
  readonly stage?: { readonly id: string; readonly queue: string; readonly gate: GateMode };
  /** Titles of the roles that review PRs in this repo. */
  readonly reviewers: readonly string[];
  /** Paths you never change: the platform engineer does, from a Needs platform patch (WORKFLOW.md). */
  readonly protected_paths: readonly string[];
  /** What each name in a move's needs means. */
  readonly needs: Readonly<Record<Requirement, string>>;
  /** Every status change the agent may make: from its own statuses, or from "none" for an issue it files. */
  readonly moves: readonly AgentMove[];
}

export function teamFacts(team: Team, role: Role): TeamFacts {
  const mine = team.catalog.comments.filter(({ by }) => by.includes("any") || by.includes(role.id));
  const stage = team.stages.find((candidate) => candidate.roleId === role.id);
  return {
    title: role.title,
    header: role.header,
    comments: mine.map(({ kind, when }) => ({ kind, when })),
    ...(stage && { stage: { id: stage.id, queue: `${role.handle}: to do`, gate: team.gateMode(stage) } }),
    reviewers: team.reviewers.map((reviewer) => reviewer.title),
    protected_paths: team.protectedPaths,
    needs: NEEDS,
    moves: agentMoves(team, role),
  };
}

function agentMoves(team: Team, role: Role): AgentMove[] {
  return transitionSpace(team)
    .filter(
      (move) =>
        move.actor === "agent" && move.allowed && move.from !== move.to && startsFromOwn(role.handle, move.from),
    )
    .map(({ from, to, requires }) => (requires.length ? { from, to, needs: requires } : { from, to }));
}

const HEADER =
  "# Generated for this run by agent-team at its pinned commit, from its catalog and this repo's config.\n" +
  "# The facts WORKFLOW.md points to. They win over any other copy.\n";

/** team.yml, as the agent reads it. Each move sits on one line, as { from, to, needs }. */
export function teamYaml(team: Team, role: Role): string {
  // No aliases: moves from one rule share its requires array, and an agent shouldn't have to resolve *a1.
  const document = new Document(teamFacts(team, role), { aliasDuplicateObjects: false });
  for (const move of (document.get("moves") as YAMLSeq<YAMLMap>).items) move.flow = true;
  return HEADER + document.toString({ lineWidth: 0 });
}
