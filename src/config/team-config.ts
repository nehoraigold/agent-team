export type GateMode = "off" | "when-flagged" | "always";

/** A calling repo's .github/agent-team/config.yml, after validation (CONTRACT.md §5.3). */
export interface TeamConfig {
  readonly version: 1;
  readonly stages?: { readonly design?: boolean };
  readonly design?: { readonly paths: readonly string[] };
  /** Reviews a repo may switch off. Each is on unless it's false. */
  readonly reviews?: { readonly "security-engineer"?: boolean };
  readonly limits?: { readonly "weekly-tech-debt"?: number };
  readonly gates?: { readonly "tech-plan"?: GateMode };
  readonly intake?: { readonly authors?: "owner" | "anyone" };
  readonly ci?: { readonly workflow: string };
  readonly tools?: readonly string[];
  /** Paths agents may never change, on top of .github/ and .claude/. */
  readonly "protected-paths"?: readonly string[];
}

/** Where a calling repo's config text comes from. */
export interface ConfigSource {
  read(): Promise<string>;
}
