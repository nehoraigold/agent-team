import type { GhApi } from "./gh-cli.ts";
import { ghJson, ghList, ghSend } from "./gh-pages.ts";
import type { IssueSummary, Issues } from "./issues.ts";

const REPO = "repos/{owner}/{repo}";

/** Issues through "gh api". {owner}/{repo} is filled in by gh from GH_REPO or the checkout. */
export class GhIssues implements Issues {
  private readonly gh: GhApi;

  constructor(gh: GhApi) {
    this.gh = gh;
  }

  async listOpen(): Promise<readonly IssueSummary[]> {
    const items = await ghList(this.gh, `${REPO}/issues?state=open&per_page=100`);
    return items.filter((item) => !item.pull_request).map(toSummary);
  }

  async get(issue: number): Promise<IssueSummary> {
    return toSummary(await ghJson(this.gh, `${REPO}/issues/${issue}`));
  }

  comment(issue: number, body: string): Promise<void> {
    return ghSend(this.gh, "POST", `${REPO}/issues/${issue}/comments`, { body });
  }

  addLabel(issue: number, label: string): Promise<void> {
    return ghSend(this.gh, "POST", `${REPO}/issues/${issue}/labels`, { labels: [label] });
  }

  async removeLabel(issue: number, label: string): Promise<void> {
    const labels = await this.labelsOf(issue);
    if (!labels.includes(label)) return;
    await ghSend(this.gh, "DELETE", `${REPO}/issues/${issue}/labels/${encodeURIComponent(label)}`);
  }

  private async labelsOf(issue: number): Promise<readonly string[]> {
    return (await this.get(issue)).labels;
  }
}

function toSummary(raw: any): IssueSummary {
  return {
    number: raw.number,
    title: raw.title,
    url: raw.html_url,
    author: raw.user.login,
    labels: raw.labels.map((label: { name: string }) => label.name),
    body: raw.body ?? "",
    open: raw.state === "open",
  };
}
