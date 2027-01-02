import type { Label } from "../labels/label.ts";
import type { Actions } from "./actions.ts";
import type { BranchRules } from "./branch-rules.ts";
import type { Issues, Timeline } from "./issues.ts";
import type { PullRequests } from "./pull-requests.ts";
import type { Releases } from "./releases.ts";

/** An issue's labels on GitHub. */
export interface IssueLabels {
  list(issue: number): Promise<readonly string[]>;
  /** Replaces the whole set in one request, so no moment exists with the status missing. */
  replace(issue: number, labels: readonly string[]): Promise<void>;
}

/** The repo's label definitions on GitHub. */
export interface RepoLabels {
  list(): Promise<readonly Label[]>;
  create(label: Label): Promise<void>;
  /** Changes the label GitHub knows as existingName (names are case-insensitive there) to match label. */
  update(existingName: string, label: Label): Promise<void>;
}

/** Everything the engine needs from GitHub, in one place for commands to depend on. */
export interface GitHub {
  readonly issueLabels: IssueLabels;
  readonly repoLabels: RepoLabels;
  readonly issues: Issues;
  readonly timeline: Timeline;
  readonly pulls: PullRequests;
  readonly actions: Actions;
  readonly branchRules: BranchRules;
  readonly releases: Releases;
}
