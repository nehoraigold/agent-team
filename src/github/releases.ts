export interface Tag {
  readonly name: string;
  /** The commit it points to. */
  readonly sha: string;
}

/** What a release needs to know about its PR. */
export interface ReleasePull {
  readonly number: number;
  /** The login of the repo's owner. */
  readonly repoOwner: string;
  readonly author: string;
  readonly fromFork: boolean;
  readonly base: string;
  readonly headRef: string;
  readonly headSha: string;
  readonly open: boolean;
  /** Set once it's merged. */
  readonly merge?: { readonly sha: string; readonly by: string };
}

/** Tags and releases on GitHub, and what has to be true before one is published. */
export interface Releases {
  pull(pr: number): Promise<ReleasePull>;
  tags(): Promise<readonly Tag[]>;
  /** Whether an active ruleset stops creating, moving and deleting every tag. */
  tagsAreProtected(): Promise<boolean>;
  /** First lines of the commits that base has and head doesn't. */
  missingFrom(head: string, base: string): Promise<readonly string[]>;
  fileAt(path: string, sha: string): Promise<string>;
  createTag(tag: Tag): Promise<void>;
  /** The release's page, or undefined if the tag has no release. */
  urlOf(tag: string): Promise<string | undefined>;
  /** Publishes a release for an existing tag and returns its page. */
  create(tag: string, notes: string): Promise<string>;
}
