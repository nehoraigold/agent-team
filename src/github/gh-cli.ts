import { execFile } from "node:child_process";

/** Runs "gh api" and returns its stdout. The seam that keeps every GitHub call out of unit tests. */
export type GhApi = (args: readonly string[], input?: string) => Promise<string>;

/**
 * Room for gh's output. Node's default, 1 MiB, is less than a busy repo's week of workflow runs, and the sweep
 * failed on it. Queries that can grow should still ask only for the fields they read (ghLines).
 */
export const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

export function ghApi(env: NodeJS.ProcessEnv): GhApi {
  return (args, input) =>
    new Promise((resolve, reject) => {
      const options = { env, maxBuffer: MAX_OUTPUT_BYTES };
      const child = execFile("gh", ["api", ...args], options, (error, stdout, stderr) => {
        if (error) reject(new Error(`gh api ${args.join(" ")} failed: ${stderr.trim() || error.message}`));
        else resolve(stdout);
      });
      if (input !== undefined) child.stdin?.end(input);
    });
}
