import type { GhApi } from "./gh-cli.ts";
import { ghJson, ghList } from "./gh-pages.ts";
import type { LinkedPullRequest, Mergeable, PullRequestSummary, PullRequests } from "./pull-requests.ts";

// A link can cross repos, and a number from another repo means nothing here, so each link names its repo.
const LINK_REPO = "repository { nameWithOwner }";

const FIELDS = `number title url isDraft isCrossRepository headRefName headRefOid baseRefName mergeable
  author { login __typename } labels(first: 100) { nodes { name } }
  ${LINK_REPO}
  closingIssuesReferences(first: 50) { nodes { number ${LINK_REPO} } }`;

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

const CLOSING = `query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) { nameWithOwner issue(number: $number) {
    closedByPullRequestsReferences(first: 100, includeClosedPrs: true) {
      nodes { number state closedAt ${LINK_REPO} }
    }
  } }
}`;

// Not "gh pr merge --auto", which merges at once when nothing blocks the PR. GitHub refuses this instead.
const ENABLE_AUTO_MERGE = `mutation($id: ID!) {
  enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: SQUASH }) { clientMutationId }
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

  async closing(issue: number): Promise<readonly LinkedPullRequest[]> {
    const args = ["graphql", ...REPO_FIELDS, "-F", `number=${issue}`, "-f", `query=${CLOSING}`];
    const { nameWithOwner, issue: raw } = JSON.parse(await this.gh(args)).data.repository;
    return inRepo(nameWithOwner, raw.closedByPullRequestsReferences.nodes as RawLinkedPr[])
      .sort((a, b) => closedAt(a) - closedAt(b) || a.number - b.number)
      .map(({ number, state }) => ({ number, state }));
  }

  async files(pr: number): Promise<readonly string[]> {
    const files = await ghList(this.gh, `repos/{owner}/{repo}/pulls/${pr}/files?per_page=100`);
    return files.flatMap((file) =>
      file.previous_filename ? [file.filename, file.previous_filename] : [file.filename],
    );
  }

  async enableAutoMerge(pr: number): Promise<void> {
    const { node_id: id } = await ghJson(this.gh, `repos/{owner}/{repo}/pulls/${pr}`);
    await this.gh(["graphql", "-f", `id=${id}`, "-f", `query=${ENABLE_AUTO_MERGE}`]);
  }
}

interface Link {
  readonly number: number;
  readonly repository: { readonly nameWithOwner: string };
}

type RawLinkedPr = Link & Pick<LinkedPullRequest, "state"> & { readonly closedAt: string | null };

const inRepo = <T extends Link>(repo: string, links: readonly T[]): T[] =>
  links.filter((link) => link.repository.nameWithOwner === repo);

/** An open PR sorts after every closed one. */
const closedAt = (pr: RawLinkedPr): number => (pr.closedAt ? Date.parse(pr.closedAt) : Number.MAX_VALUE);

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
    baseRef: raw.baseRefName,
    headSha: raw.headRefOid,
    labels: raw.labels.nodes.map((label: { name: string }) => label.name),
    mergeable: raw.mergeable as Mergeable,
    closes: inRepo(raw.repository.nameWithOwner, raw.closingIssuesReferences.nodes as Link[]).map(
      (issue) => issue.number,
    ),
  };
}
