import type { GhApi } from "./gh-cli.ts";
import { ghList } from "./gh-pages.ts";
import type { Mergeable, PullRequestSummary, PullRequests } from "./pull-requests.ts";

const FIELDS = `number title url isDraft isCrossRepository headRefName headRefOid mergeable
  author { login __typename } labels(first: 100) { nodes { name } }
  closingIssuesReferences(first: 50) { nodes { number } }`;

const LIST = `query($owner: String!, $repo: String!, $endCursor: String) {
  repository(owner: $owner, name: $repo) {
    pullRequests(states: OPEN, first: 50, after: $endCursor) {
      nodes { ${FIELDS} }
      pageInfo { hasNextPage endCursor }
    }
  }
}`;

const ONE = `query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) { pullRequest(number: $number) { ${FIELDS} } }
}`;

const REPO_FIELDS = ["-F", "owner={owner}", "-F", "repo={repo}"];

/** PRs through "gh api graphql", which alone gives the issues a PR closes. */
export class GhPullRequests implements PullRequests {
  private readonly gh: GhApi;

  constructor(gh: GhApi) {
    this.gh = gh;
  }

  async listOpen(): Promise<readonly PullRequestSummary[]> {
    const args = ["graphql", "--paginate", "--slurp", ...REPO_FIELDS, "-f", `query=${LIST}`];
    const pages = JSON.parse(await this.gh(args)) as any[];
    return pages.flatMap((page) => page.data.repository.pullRequests.nodes).map(toSummary);
  }

  async get(pr: number): Promise<PullRequestSummary> {
    const args = ["graphql", ...REPO_FIELDS, "-F", `number=${pr}`, "-f", `query=${ONE}`];
    return toSummary(JSON.parse(await this.gh(args)).data.repository.pullRequest);
  }

  async files(pr: number): Promise<readonly string[]> {
    const files = await ghList(this.gh, `repos/{owner}/{repo}/pulls/${pr}/files?per_page=100`);
    return files.flatMap((file) =>
      file.previous_filename ? [file.filename, file.previous_filename] : [file.filename],
    );
  }
}

function toSummary(raw: any): PullRequestSummary {
  const author = raw.author?.__typename === "Bot" ? `${raw.author.login}[bot]` : (raw.author?.login ?? "ghost");
  return {
    number: raw.number,
    title: raw.title,
    url: raw.url,
    author,
    draft: raw.isDraft,
    fromFork: raw.isCrossRepository,
    headRef: raw.headRefName,
    headSha: raw.headRefOid,
    labels: raw.labels.nodes.map((label: { name: string }) => label.name),
    mergeable: raw.mergeable as Mergeable,
    closes: raw.closingIssuesReferences.nodes.map((issue: { number: number }) => issue.number),
  };
}
