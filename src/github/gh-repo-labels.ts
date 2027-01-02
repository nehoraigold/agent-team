import type { Label } from "../labels/label.ts";
import type { GhApi } from "./gh-cli.ts";
import type { RepoLabels } from "./github.ts";

/** RepoLabels through "gh api". */
export class GhRepoLabels implements RepoLabels {
  private readonly gh: GhApi;

  constructor(gh: GhApi) {
    this.gh = gh;
  }

  async list(): Promise<readonly Label[]> {
    const jq = '.[] | {name, color, description: (.description // "")}';
    const out = await this.gh(["repos/{owner}/{repo}/labels", "--paginate", "--jq", jq]);
    return out
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as Label);
  }

  async create(label: Label): Promise<void> {
    const body = JSON.stringify({ name: label.name, color: label.color, description: label.description });
    await this.gh(["--method", "POST", "repos/{owner}/{repo}/labels", "--input", "-"], body);
  }

  async update(existingName: string, label: Label): Promise<void> {
    const path = `repos/{owner}/{repo}/labels/${encodeURIComponent(existingName)}`;
    const body = JSON.stringify({ new_name: label.name, color: label.color, description: label.description });
    await this.gh(["--method", "PATCH", path, "--input", "-"], body);
  }
}
