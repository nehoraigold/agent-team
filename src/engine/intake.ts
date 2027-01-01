import type { Team } from "../team/team.ts";

/** Whose issues the team may take (config intake.authors). With "owner", only the owner's and the agents' own. */
export class Intake {
  private readonly anyone: boolean;
  private readonly trusted: ReadonlySet<string>;

  constructor(team: Team, owner: string) {
    this.anyone = team.config.intake?.authors === "anyone";
    this.trusted = new Set([owner, team.catalog.trust.bot]);
  }

  allows(author: string): boolean {
    return this.anyone || this.trusted.has(author);
  }
}
