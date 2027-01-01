import { execFile } from "node:child_process";

// A page of 100 workflow runs is over 1 MB, Node's default limit, and one call may read several pages.
const MAX_OUTPUT_BYTES = 256 * 1024 * 1024;

/** Runs "gh api" and returns its stdout. The seam that keeps every GitHub call out of unit tests. */
export type GhApi = (args: readonly string[], input?: string) => Promise<string>;

export function ghApi(env: NodeJS.ProcessEnv): GhApi {
  return (args, input) =>
    new Promise((resolve, reject) => {
      const child = execFile("gh", ["api", ...args], { env, maxBuffer: MAX_OUTPUT_BYTES }, (error, stdout, stderr) => {
        if (error) reject(new Error(`gh api ${args.join(" ")} failed: ${stderr.trim() || error.message}`));
        else resolve(stdout);
      });
      if (input !== undefined) child.stdin?.end(input);
    });
}
