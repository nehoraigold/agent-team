import type { GhApi } from "./gh-cli.ts";
import type { IssueLabels } from "./github.ts";

/** IssueLabels through "gh api". {owner}/{repo} is filled in by gh from GH_REPO or the checkout. */
export class GhIssueLabels implements IssueLabels {
  private readonly gh: GhApi;

  constructor(gh: GhApi) {
    this.gh = gh;
  }

  async list(issue: number): Promise<readonly string[]> {
    const out = await this.gh([`repos/{owner}/{repo}/issues/${issue}/labels`, "--paginate", "--jq", ".[].name"]);
    return out.split("\n").filter((line) => line !== "");
  }

  async replace(issue: number, labels: readonly string[]): Promise<void> {
    const body = JSON.stringify({ labels });
    await this.gh(["--method", "PUT", `repos/{owner}/{repo}/issues/${issue}/labels`, "--input", "-"], body);
  }
}
