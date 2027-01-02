import type { GhApi } from "./gh-cli.ts";
import { GhActions } from "./gh-actions.ts";
import { GhBranchRules } from "./gh-branch-rules.ts";
import { GhIssueLabels } from "./gh-issue-labels.ts";
import { GhIssues } from "./gh-issues.ts";
import { GhPullRequests } from "./gh-pull-requests.ts";
import { GhReleases } from "./gh-releases.ts";
import { GhRepoLabels } from "./gh-repo-labels.ts";
import { GhTimeline } from "./gh-timeline.ts";
import type { GitHub } from "./github.ts";

/** The real GitHub, through the gh CLI. */
export function ghGitHub(gh: GhApi, defaultBranch: string): GitHub {
  return {
    issueLabels: new GhIssueLabels(gh),
    repoLabels: new GhRepoLabels(gh),
    issues: new GhIssues(gh),
    timeline: new GhTimeline(gh),
    pulls: new GhPullRequests(gh),
    actions: new GhActions(gh, defaultBranch),
    branchRules: new GhBranchRules(gh),
    releases: new GhReleases(gh),
  };
}
