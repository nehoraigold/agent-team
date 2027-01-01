import { execFile } from "node:child_process";

/** Runs "gh api" and returns its stdout. The seam that keeps every GitHub call out of unit tests. */
export type GhApi = (args: readonly string[], input?: string) => Promise<string>;

export function ghApi(env: NodeJS.ProcessEnv): GhApi {
  return (args, input) =>
    new Promise((resolve, reject) => {
      const child = execFile("gh", ["api", ...args], { env }, (error, stdout, stderr) => {
        if (error) reject(new Error(`gh api ${args.join(" ")} failed: ${stderr.trim() || error.message}`));
        else resolve(stdout);
      });
      if (input !== undefined) child.stdin?.end(input);
    });
}
