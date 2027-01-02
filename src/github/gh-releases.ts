import type { GhApi } from "./gh-cli.ts";
import { ghJson, ghList, ghPages, ghSend } from "./gh-pages.ts";
import type { ReleasePull, Releases, Tag } from "./releases.ts";

const REPO = "repos/{owner}/{repo}";
const TAG_RULES = ["creation", "update", "deletion"];

/** Tags and releases through "gh api". */
export class GhReleases implements Releases {
  private readonly gh: GhApi;

  constructor(gh: GhApi) {
    this.gh = gh;
  }

  async pull(pr: number): Promise<ReleasePull> {
    const raw = await ghJson(this.gh, `${REPO}/pulls/${pr}`);
    return {
      number: raw.number,
      repoOwner: raw.base.repo.owner.login,
      author: raw.user.login,
      fromFork: raw.head.repo?.full_name !== raw.base.repo.full_name,
      base: raw.base.ref,
      headRef: raw.head.ref,
      headSha: raw.head.sha,
      open: raw.state === "open",
      ...(raw.merged && { merge: { sha: raw.merge_commit_sha, by: raw.merged_by.login } }),
    };
  }

  async tags(): Promise<readonly Tag[]> {
    const tags = await ghList(this.gh, `${REPO}/tags?per_page=100`);
    return tags.map((tag) => ({ name: tag.name, sha: tag.commit.sha }));
  }

  async tagsAreProtected(): Promise<boolean> {
    const rulesets = await ghList(this.gh, `${REPO}/rulesets?targets=tag&per_page=100`);
    const active = rulesets.filter((ruleset) => ruleset.enforcement === "active");
    const details = await Promise.all(active.map(({ id }) => ghJson(this.gh, `${REPO}/rulesets/${id}`)));
    return details.some(protectsEveryTag);
  }

  async missingFrom(head: string, base: string): Promise<readonly string[]> {
    const pages = await ghPages(this.gh, `${REPO}/compare/${head}...${base}?per_page=100`);
    return pages.flatMap((page) => page.commits).map(({ commit }) => commit.message.split("\n")[0]);
  }

  async fileAt(path: string, sha: string): Promise<string> {
    return Buffer.from((await ghJson(this.gh, `${REPO}/contents/${path}?ref=${sha}`)).content, "base64").toString();
  }

  createTag({ name, sha }: Tag): Promise<void> {
    return ghSend(this.gh, "POST", `${REPO}/git/refs`, { ref: `refs/tags/${name}`, sha });
  }

  async urlOf(tag: string): Promise<string | undefined> {
    const releases = await ghList(this.gh, `${REPO}/releases?per_page=100`);
    return releases.find((release) => release.tag_name === tag && !release.draft)?.html_url;
  }

  async create(tag: string, notes: string): Promise<string> {
    const body = JSON.stringify({ tag_name: tag, name: tag, body: notes });
    return JSON.parse(await this.gh(["--method", "POST", `${REPO}/releases`, "--input", "-"], body)).html_url;
  }
}

function protectsEveryTag(ruleset: any): boolean {
  const { include, exclude } = ruleset.conditions.ref_name;
  const rules = ruleset.rules.map((rule: { type: string }) => rule.type);
  return include.includes("~ALL") && exclude.length === 0 && TAG_RULES.every((rule) => rules.includes(rule));
}
