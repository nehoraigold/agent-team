import { execFileSync } from "node:child_process";

/** What "gh api --paginate --jq" prints for these pages, so a test checks the filter itself. Needs jq installed. */
export function runJq(filter: string, pages: readonly unknown[]): string {
  const input = pages.map((page) => JSON.stringify(page)).join("\n");
  return execFileSync("jq", ["--compact-output", filter], { input, encoding: "utf8" });
}
