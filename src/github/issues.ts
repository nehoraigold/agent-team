/** An open or closed issue, as the engine reads it. */
export interface IssueSummary {
  readonly number: number;
  readonly title: string;
  /** Its page on GitHub. */
  readonly url: string;
  readonly author: string;
  readonly labels: readonly string[];
  readonly body: string;
  readonly open: boolean;
}

/** Issues on GitHub. PRs share the numbering, so comments and labels work on PRs too. */
export interface Issues {
  /** Every open issue, without PRs. */
  listOpen(): Promise<readonly IssueSummary[]>;
  get(issue: number): Promise<IssueSummary>;
  comment(issue: number, body: string): Promise<void>;
  addLabel(issue: number, label: string): Promise<void>;
  /** Does nothing if the label isn't there. */
  removeLabel(issue: number, label: string): Promise<void>;
}

export interface TimelineEvent {
  readonly kind: "labeled" | "unlabeled" | "commented";
  /** Who added or removed the label, or wrote the comment. */
  readonly actor: string;
  /** ISO 8601. */
  readonly at: string;
  readonly label?: string;
  readonly body?: string;
}

/** What happened to an issue or PR, oldest first. */
export interface Timeline {
  events(issue: number): Promise<readonly TimelineEvent[]>;
}
