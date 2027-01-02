import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadCatalog } from "../../src/catalog/load-catalog.ts";
import type { Catalog } from "../../src/catalog/catalog.ts";
import { FileConfigSource } from "../../src/config/config-sources.ts";
import { loadConfig } from "../../src/config/load-config.ts";
import type { GateMode, TeamConfig } from "../../src/config/team-config.ts";
import { Team } from "../../src/team/team.ts";

export const ROOT = fileURLToPath(new URL("../..", import.meta.url));
export const SCHEMA = join(ROOT, "schema", "config.v1.json");
export const FIXTURES = join(ROOT, "test", "fixtures");
export const CONFIGS = ["app", "backend", "minimal"] as const;
export type ConfigName = (typeof CONFIGS)[number];

export const realCatalog = (): Promise<Catalog> => loadCatalog(join(ROOT, "catalog"));

export const fixtureConfig = (name: ConfigName): Promise<TeamConfig> =>
  loadConfig(new FileConfigSource(join(FIXTURES, `${name}.yml`)), SCHEMA);

/** The real catalog with one of the fixture configs: what a calling repo like it would get. */
export async function teamFor(name: ConfigName): Promise<Team> {
  return new Team(await realCatalog(), await fixtureConfig(name));
}

/** The team of a repo like a fixture, with another mode for its tech plan gate. No fixture has "always". */
export async function teamWithPlanGate(name: ConfigName, mode: GateMode): Promise<Team> {
  const { catalog, config } = await teamFor(name);
  return new Team(catalog, { ...config, gates: { "tech-plan": mode } });
}

/** Source text for a ConfigSource, for validation tests. */
export const textSource = (text: string) => ({ read: async () => text });
