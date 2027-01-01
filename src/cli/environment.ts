import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Actor } from "../catalog/catalog.ts";
import { loadCatalog } from "../catalog/load-catalog.ts";
import { DefaultBranchConfigSource, FileConfigSource } from "../config/config-sources.ts";
import { loadConfig } from "../config/load-config.ts";
import { Team } from "../team/team.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const ACTORS: readonly Actor[] = ["engine", "agent", "resume", "owner", "platform"];

export class UsageError extends Error {}

/**
 * Builds the calling repo's team. AGENT_TEAM_CONFIG names a config file for local runs;
 * otherwise the config comes from origin/$DEFAULT_BRANCH (default main), never from the checkout.
 */
export async function loadTeam(env: NodeJS.ProcessEnv, cwd: string): Promise<Team> {
  const source = env.AGENT_TEAM_CONFIG
    ? new FileConfigSource(env.AGENT_TEAM_CONFIG)
    : new DefaultBranchConfigSource(env.DEFAULT_BRANCH || "main", cwd);
  const [catalog, config] = await Promise.all([
    loadCatalog(join(ROOT, "catalog")),
    loadConfig(source, join(ROOT, "schema", "config.v1.json")),
  ]);
  return new Team(catalog, config);
}

/** Who is acting. From the environment, not a flag, so an agent's allowed command can't claim to be the engine. */
export function actorFrom(env: NodeJS.ProcessEnv): Actor {
  const actor = env.AGENT_TEAM_ACTOR || "agent";
  if (!(ACTORS as readonly string[]).includes(actor)) {
    throw new UsageError(`AGENT_TEAM_ACTOR must be one of ${ACTORS.join(", ")}, not "${actor}".`);
  }
  return actor as Actor;
}
