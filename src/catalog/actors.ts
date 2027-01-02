/** Who may make a status change (catalog/transitions.yml's by), as set-status takes it from AGENT_TEAM_ACTOR. */
export const ACTORS = ["engine", "agent", "resume", "owner", "platform"] as const;
export type Actor = (typeof ACTORS)[number];
