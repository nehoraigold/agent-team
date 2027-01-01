import type { Actions, WorkflowRun } from "./actions.ts";
import type { GhApi } from "./gh-cli.ts";
import { ghJson, ghPages, ghSend } from "./gh-pages.ts";

const REPO = "repos/{owner}/{repo}";

/** GitHub Actions through "gh api". Dispatches run on the default branch. */
export class GhActions implements Actions {
  private readonly gh: GhApi;
  private readonly defaultBranch: string;

  constructor(gh: GhApi, defaultBranch: string) {
    this.gh = gh;
    this.defaultBranch = defaultBranch;
  }

  dispatch(workflow: string, inputs: Readonly<Record<string, string>> = {}): Promise<void> {
    const path = `${REPO}/actions/workflows/${workflow}/dispatches`;
    return ghSend(this.gh, "POST", path, { ref: this.defaultBranch, inputs });
  }

  async runs(workflow: string, event: string, since: string): Promise<readonly WorkflowRun[]> {
    const query = `event=${event}&created=${encodeURIComponent(`>=${since}`)}&per_page=100`;
    const pages = await ghPages(this.gh, `${REPO}/actions/workflows/${workflow}/runs?${query}`);
    return pages.flatMap((page) => page.workflow_runs).map(toRun);
  }

  rerunFailed(run: number): Promise<void> {
    return ghSend(this.gh, "POST", `${REPO}/actions/runs/${run}/rerun-failed-jobs`);
  }

  async lastCommitAt(ref: string): Promise<string> {
    return (await ghJson(this.gh, `${REPO}/commits/${encodeURIComponent(ref)}`)).commit.committer.date;
  }
}

function toRun(raw: any): WorkflowRun {
  return {
    id: raw.id,
    title: raw.display_title,
    url: raw.html_url,
    event: raw.event,
    headBranch: raw.head_branch,
    headSha: raw.head_sha,
    fromFork: raw.head_repository?.full_name !== raw.repository.full_name,
    status: raw.status,
    conclusion: raw.conclusion,
    attempt: raw.run_attempt,
    createdAt: raw.created_at,
  };
}
