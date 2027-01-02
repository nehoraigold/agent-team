import type { Actions, WorkflowRun } from "./actions.ts";
import type { GhApi } from "./gh-cli.ts";
import { ghJson, ghLines, ghSend } from "./gh-pages.ts";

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

  runs(workflow: string, event: string, since: string): Promise<readonly WorkflowRun[]> {
    return this.list(workflow, `event=${event}&created=${encodeURIComponent(`>=${since}`)}`);
  }

  runsFor(workflow: string, branch: string): Promise<readonly WorkflowRun[]> {
    return this.list(workflow, `branch=${encodeURIComponent(branch)}`);
  }

  rerunFailed(run: number): Promise<void> {
    return ghSend(this.gh, "POST", `${REPO}/actions/runs/${run}/rerun-failed-jobs`);
  }

  async lastCommitAt(ref: string): Promise<string> {
    return (await ghJson(this.gh, `${REPO}/commits/${encodeURIComponent(ref)}`)).commit.committer.date;
  }

  private async list(workflow: string, query: string): Promise<readonly WorkflowRun[]> {
    const path = `${REPO}/actions/workflows/${workflow}/runs?${query}&per_page=100`;
    return (await ghLines(this.gh, path, RUN_FIELDS)).map(toRun);
  }
}

/** Only the fields toRun reads, so a week of runs stays small (a full run object is several KB). */
const RUN_FIELDS =
  ".workflow_runs[] | {id, display_title, html_url, event, head_branch, head_sha, status, conclusion, run_attempt, " +
  "created_at, fromFork: (.head_repository.full_name != .repository.full_name)}";

function toRun(raw: any): WorkflowRun {
  return {
    id: raw.id,
    title: raw.display_title,
    url: raw.html_url,
    event: raw.event,
    headBranch: raw.head_branch,
    headSha: raw.head_sha,
    fromFork: raw.fromFork,
    status: raw.status,
    conclusion: raw.conclusion,
    attempt: raw.run_attempt,
    createdAt: raw.created_at,
  };
}
