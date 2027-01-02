import type { Team } from "../team/team.ts";

/** Whether the owner or the team's own agents made it, and not someone from outside. */
export const isOwnerOrAgent = (author: string, team: Team, owner: string): boolean =>
  author === owner || author === team.catalog.trust.bot;

/** Whose issues the team may take (config intake.authors). With "owner", only the owner's and the agents' own. */
export class Intake {
  private readonly team: Team;
  private readonly owner: string;

  constructor(team: Team, owner: string) {
    this.team = team;
    this.owner = owner;
  }

  allows(author: string): boolean {
    return this.team.config.intake?.authors === "anyone" || isOwnerOrAgent(author, this.team, this.owner);
  }
}
