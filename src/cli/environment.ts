import { join } from "node:path";
import type { Actor } from "../catalog/catalog.ts";
import { loadCatalog } from "../catalog/load-catalog.ts";
import { DefaultBranchConfigSource, FileConfigSource } from "../config/config-sources.ts";
import { loadConfig } from "../config/load-config.ts";
import { ROOT } from "../root.ts";
import { Team } from "../team/team.ts";
import { defaultBranch } from "./io.ts";

const ACTORS: readonly Actor[] = ["engine", "agent", "resume", "owner", "platform"];

export class UsageError extends Error {}

/**
 * Builds the calling repo's team. AGENT_TEAM_CONFIG names a config file for local runs;
 * otherwise the config comes from origin/$DEFAULT_BRANCH (default main), never from the checkout.
 */
export async function loadTeam(env: NodeJS.ProcessEnv, cwd: string): Promise<Team> {
  const source = env.AGENT_TEAM_CONFIG
    ? new FileConfigSource(env.AGENT_TEAM_CONFIG)
    : new DefaultBranchConfigSource(defaultBranch(env), cwd);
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

export function requireEnv(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value) throw new UsageError(`${name} must be set.`);
  return value;
}

/** A positive whole number from an argument or environment variable. */
export function positiveInt(text: string | undefined, what: string): number {
  const number = Number(text);
  if (!text || !Number.isInteger(number) || number <= 0)
    throw new UsageError(`${what} must be a positive whole number.`);
  return number;
}
