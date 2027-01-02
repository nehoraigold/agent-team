import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { ROOT } from "./team.ts";

export type Permissions = Record<string, "read" | "write" | "none">;
export type Step = {
  id?: string;
  name?: string;
  if?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, unknown>;
  "continue-on-error"?: unknown;
  "timeout-minutes"?: unknown;
  "working-directory"?: string;
};
export type Job = {
  needs?: string | string[];
  if?: string;
  uses?: string;
  with?: Record<string, unknown>;
  secrets?: Record<string, unknown> | "inherit";
  permissions?: Permissions;
  steps?: Step[];
  "timeout-minutes"?: unknown;
};
export type Input = { type: string; required?: boolean; default?: unknown };
export interface Workflow {
  readonly file: string;
  readonly text: string;
  readonly name: string;
  readonly on: Record<string, any>;
  readonly permissions?: Permissions;
  readonly jobs: Record<string, Job>;
  readonly "run-name"?: string;
  readonly concurrency?: { group?: string; "cancel-in-progress"?: boolean };
}

export const WORKFLOWS = join(ROOT, ".github", "workflows");
export const TEMPLATES = join(ROOT, "templates", ".github", "workflows");

/** agent-team's own entry points: it calls its team as any calling repo does, so they're calling-repo files. */
export const isEntryPoint = (file: string): boolean => /^agent-[\w-]+\.ya?ml$/.test(file);

export async function readWorkflows(folder: string): Promise<Workflow[]> {
  const names = (await readdir(folder)).filter((name) => /\.ya?ml$/.test(name)).sort();
  return Promise.all(
    names.map(async (file) => {
      const text = await readFile(join(folder, file), "utf8");
      return { file, text, ...(parse(text) as Omit<Workflow, "file" | "text">) };
    }),
  );
}

/** A reusable workflow's interface: what its workflow_call trigger declares. */
export function callInterface(workflow: Workflow) {
  const call = (typeof workflow.on === "object" && workflow.on.workflow_call) || {};
  return {
    inputs: (call.inputs ?? {}) as Record<string, Input>,
    secrets: (call.secrets ?? {}) as Record<string, { required?: boolean }>,
  };
}

const LEVEL = { none: 0, read: 1, write: 2 } as const;

/** What a caller must grant: each scope at the strongest level any of the workflow's jobs asks for. */
export function requiredPermissions(workflow: Workflow): Permissions {
  const merged: Permissions = {};
  for (const job of Object.values(workflow.jobs)) {
    for (const [scope, level] of Object.entries(job.permissions ?? {})) {
      if (LEVEL[level] > LEVEL[merged[scope] ?? "none"]) merged[scope] = level;
    }
  }
  return merged;
}

export function grants(granted: Permissions, needed: Permissions): string[] {
  return Object.entries(needed)
    .filter(([scope, level]) => LEVEL[granted[scope] ?? "none"] < LEVEL[level])
    .map(([scope, level]) => `${scope}: ${level}`);
}

export const describePermissions = (permissions: Permissions): string =>
  Object.entries(permissions)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([scope, level]) => `${scope}: ${level}`)
    .join(", ");
