import { readFile } from "node:fs/promises";
import { Ajv } from "ajv";
import { parse } from "yaml";
import type { ConfigSource, TeamConfig } from "./team-config.ts";

export class InvalidConfigError extends Error {}

/** Parses and validates a calling repo's config against schema/config.v1.json. */
export async function loadConfig(source: ConfigSource, schemaPath: string): Promise<TeamConfig> {
  const schema = JSON.parse(await readFile(schemaPath, "utf8"));
  const config: unknown = parse(await source.read());
  const validate = new Ajv({ allErrors: true }).compile(schema);
  if (!validate(config)) {
    // Ajv always sets errors when validation fails.
    const problems = validate.errors!.map((e) => `${e.instancePath || "/"} ${e.message}`);
    throw new InvalidConfigError(`.github/agent-team/config.yml is invalid:\n- ${problems.join("\n- ")}`);
  }
  return config as TeamConfig;
}
