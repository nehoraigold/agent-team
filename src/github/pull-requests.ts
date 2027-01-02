export type Mergeable = "MERGEABLE" | "CONFLICTING" | "UNKNOWN";

export interface PullRequestSummary {
  readonly number: number;
  readonly title: string;
  /** Its page on GitHub. */
  readonly url: string;
  /** A GitHub App's login ends in "[bot]", as in the REST API. */
  readonly author: string;
  readonly draft: boolean;
  readonly fromFork: boolean;
  readonly headRef: string;
  /** The branch it merges into. */
  readonly baseRef: string;
  readonly headSha: string;
  readonly labels: readonly string[];
  readonly mergeable: Mergeable;
  /** The issues it closes when it merges. */
  readonly closes: readonly number[];
}

/** A PR that says it closes an issue, whatever became of it. */
export interface LinkedPullRequest {
  readonly number: number;
  readonly state: "OPEN" | "CLOSED" | "MERGED";
}

export interface PullRequests {
  listOpen(): Promise<readonly PullRequestSummary[]>;
  get(pr: number): Promise<PullRequestSummary>;
  /** This repo's PRs that close the issue: closed and merged ones in the order they closed, then open ones. */
  closing(issue: number): Promise<readonly LinkedPullRequest[]>;
  /** Every path the PR changes, including the old path of a moved file. */
  files(pr: number): Promise<readonly string[]>;
  /** Squash-merges the PR once its requirements are met. Never merges at once: throws if nothing blocks it now. */
  enableAutoMerge(pr: number): Promise<void>;
}
