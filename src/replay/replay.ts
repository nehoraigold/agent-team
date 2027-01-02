/** A blocking item that the PR's original reviews found. */
export interface KnownItem {
  readonly what: string;
  /** Ids of the roles that should find it. Empty if a replay can't show the problem. */
  readonly by: readonly string[];
  /** Patterns for the file that the item names, and for its text. */
  readonly in: string;
  readonly words: string;
  /** What the original reviews wrote, which the patterns must match. */
  readonly said: readonly BlockingItem[];
}

/** One past review in evals/reviews.yml. */
export interface ReviewCase {
  readonly pr: number;
  readonly title: string;
  /** The commit that was reviewed. */
  readonly head: string;
  /** None for a clean PR. */
  readonly finds: readonly KnownItem[];
}

export interface ReviewCases {
  readonly reviewers: readonly string[];
  readonly cases: readonly ReviewCase[];
}

export interface BlockingItem {
  readonly file: string;
  readonly problem: string;
}

/** What one replayed review said and cost. */
export interface Review {
  readonly blocking: readonly BlockingItem[];
  readonly turns: number;
  /** In US dollars, at API prices. */
  readonly cost: number;
  /** Why it gave no verdict. Its cost still counts. */
  readonly failed?: string;
}

export interface ReviewRequest {
  readonly reviewCase: ReviewCase;
  /** The reviewer's role id. */
  readonly role: string;
  /** Holds the repo at the reviewed commit, and its diff. */
  readonly folder: string;
}

export interface Reviewer {
  review(request: ReviewRequest): Promise<Review>;
}

export interface Snapshots {
  /** Writes the case's repo/ and change.diff into the folder, with no git history or remote. */
  write(reviewCase: ReviewCase, folder: string): Promise<void>;
}
