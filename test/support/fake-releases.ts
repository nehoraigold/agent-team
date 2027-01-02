import type { ReleasePull, Releases, Tag } from "../../src/github/releases.ts";

/** An in-memory side of GitHub that releases come from. */
export class FakeReleases implements Releases {
  readonly pulls = new Map<number, ReleasePull>();
  readonly tagList: Tag[] = [];
  readonly published = new Map<string, string>();
  /** CHANGELOG.md by commit. */
  readonly changelogs = new Map<string, string>();
  /** Commits that the branch lacks, by "head...base". */
  readonly missing = new Map<string, string[]>();
  protectedTags = true;

  pull = async (pr: number) => {
    const pull = this.pulls.get(pr);
    if (!pull) throw new Error(`HTTP 404: no PR #${pr}`);
    return pull;
  };
  tags = async () => this.tagList;
  tagsAreProtected = async () => this.protectedTags;
  missingFrom = async (head: string, base: string) => this.missing.get(`${head}...${base}`) ?? [];
  fileAt = async (_path: string, sha: string) => this.changelogs.get(sha) ?? "";
  createTag = async (tag: Tag) => void this.tagList.push(tag);
  urlOf = async (tag: string) => (this.published.has(tag) ? `https://github.com/o/r/releases/tag/${tag}` : undefined);
  create = async (tag: string, notes: string) => {
    // GitHub would create the tag itself, on main's tip instead of the checked commit.
    if (!this.tagList.some(({ name }) => name === tag)) throw new Error(`The release's tag ${tag} doesn't exist yet`);
    this.published.set(tag, notes);
    return (await this.urlOf(tag))!;
  };
}
