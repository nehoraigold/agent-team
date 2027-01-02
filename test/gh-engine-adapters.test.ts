import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GhActions } from "../src/github/gh-actions.ts";
import { GhBranchRules } from "../src/github/gh-branch-rules.ts";
import { ghGitHub } from "../src/github/gh-github.ts";
import { GhIssues } from "../src/github/gh-issues.ts";
import { GhPullRequests } from "../src/github/gh-pull-requests.ts";
import { GhTimeline } from "../src/github/gh-timeline.ts";
import { fakeGh } from "./support/fakes.ts";
import { runJq } from "./support/jq.ts";

const pages = (...items: unknown[][]) => JSON.stringify(items);
const rawIssue = (number: number, fields: object = {}) => ({
  number,
  title: `T${number}`,
  url: `https://api.github.com/repos/o/r/issues/${number}`,
  html_url: `https://github.com/o/r/issues/${number}`,
  user: { login: "owner" },
  labels: [{ name: "qa: to do" }],
  body: null,
  state: "open",
  ...fields,
});

describe("GhIssues", () => {
  it("AC-24: lists open issues across pages, without PRs, each with its page", async () => {
    const gh = fakeGh(() => pages([rawIssue(1), rawIssue(2, { pull_request: {} })], [rawIssue(3, { body: "b" })]));
    const issues = await new GhIssues(gh).listOpen();
    assert.deepEqual(
      issues.map((issue) => [issue.number, issue.body]),
      [
        [1, ""],
        [3, "b"],
      ],
    );
    assert.deepEqual(issues[0], {
      number: 1,
      title: "T1",
      url: "https://github.com/o/r/issues/1",
      author: "owner",
      labels: ["qa: to do"],
      body: "",
      open: true,
    });
    assert.deepEqual(gh.calls[0]!.args, [
      "repos/{owner}/{repo}/issues?state=open&per_page=100",
      "--paginate",
      "--slurp",
    ]);
  });

  it("gets one issue, closed or open", async () => {
    const gh = fakeGh(() => JSON.stringify(rawIssue(4, { state: "closed" })));
    assert.equal((await new GhIssues(gh).get(4)).open, false);
    assert.deepEqual(gh.calls[0]!.args, ["repos/{owner}/{repo}/issues/4"]);
  });

  it("comments and adds a label with JSON bodies", async () => {
    const gh = fakeGh();
    await new GhIssues(gh).comment(4, "hi");
    await new GhIssues(gh).addLabel(4, "on hold");
    assert.deepEqual(gh.calls, [
      { args: ["--method", "POST", "repos/{owner}/{repo}/issues/4/comments", "--input", "-"], input: '{"body":"hi"}' },
      {
        args: ["--method", "POST", "repos/{owner}/{repo}/issues/4/labels", "--input", "-"],
        input: '{"labels":["on hold"]}',
      },
    ]);
  });

  it("removes a label only if it's there, with its name encoded", async () => {
    const gh = fakeGh((args) => (args[0] === "--method" ? "" : JSON.stringify(rawIssue(4))));
    await new GhIssues(gh).removeLabel(4, "qa: to do");
    await new GhIssues(gh).removeLabel(4, "absent");
    assert.deepEqual(
      gh.calls.map((call) => call.args),
      [
        ["repos/{owner}/{repo}/issues/4"],
        ["--method", "DELETE", "repos/{owner}/{repo}/issues/4/labels/qa%3A%20to%20do"],
        ["repos/{owner}/{repo}/issues/4"],
      ],
    );
  });
});

describe("GhTimeline", () => {
  it("keeps label changes and comments, oldest first", async () => {
    const gh = fakeGh(() =>
      pages(
        [
          { event: "labeled", actor: { login: "a" }, created_at: "t1", label: { name: "x" } },
          { event: "cross-referenced", created_at: "t2" },
          { event: "commented", user: { login: "b" }, created_at: "t3", body: null },
        ],
        [{ event: "unlabeled", actor: { login: "c" }, created_at: "t4", label: { name: "y" } }],
      ),
    );
    assert.deepEqual(await new GhTimeline(gh).events(5), [
      { kind: "labeled", actor: "a", at: "t1", label: "x" },
      { kind: "commented", actor: "b", at: "t3", body: "" },
      { kind: "unlabeled", actor: "c", at: "t4", label: "y" },
    ]);
    assert.deepEqual(gh.calls[0]!.args, [
      "repos/{owner}/{repo}/issues/5/timeline?per_page=100",
      "--paginate",
      "--slurp",
    ]);
  });
});

describe("GhPullRequests", () => {
  const node = (fields: object = {}) => ({
    number: 9,
    title: "T9",
    url: "https://github.com/o/r/pull/9",
    isDraft: false,
    isCrossRepository: false,
    headRefName: "claude/1-x",
    headRefOid: "sha",
    baseRefName: "main",
    mergeable: "CONFLICTING",
    author: { login: "claude", __typename: "Bot" },
    labels: { nodes: [{ name: "review: skip" }] },
    repository: { nameWithOwner: "o/r" },
    closingIssuesReferences: {
      nodes: [
        { number: 1, repository: { nameWithOwner: "o/r" } },
        { number: 12, repository: { nameWithOwner: "o/other" } },
      ],
    },
    ...fields,
  });

  it("AC-24: lists open PRs across GraphQL pages, with title, page and a bot's login as REST writes it", async () => {
    const page = (nodes: object[]) => ({ data: { repository: { pullRequests: { nodes } } } });
    const gh = fakeGh(() =>
      JSON.stringify([page([node()]), page([node({ number: 10, author: { login: "owner", __typename: "User" } })])]),
    );
    const prs = await new GhPullRequests(gh).listOpen();
    assert.deepEqual(prs[0], {
      number: 9,
      title: "T9",
      url: "https://github.com/o/r/pull/9",
      author: "claude[bot]",
      draft: false,
      fromFork: false,
      headRef: "claude/1-x",
      baseRef: "main",
      headSha: "sha",
      labels: ["review: skip"],
      mergeable: "CONFLICTING",
      closes: [1],
    });
    assert.equal(prs[1]!.author, "owner");
    assert.deepEqual(gh.calls[0]!.args.slice(0, 7), [
      "graphql",
      "--paginate",
      "--slurp",
      "-F",
      "owner={owner}",
      "-F",
      "repo={repo}",
    ]);
    assert.match(gh.calls[0]!.args[8]!, /nodes \{ number title url /);
    assert.match(gh.calls[0]!.args[8]!, /^query=query\(\$owner: String!, \$repo: String!, \$endCursor: String\)/);
  });

  it("gets one PR, and calls a deleted author ghost", async () => {
    const gh = fakeGh(() => JSON.stringify({ data: { repository: { pullRequest: node({ author: null }) } } }));
    assert.equal((await new GhPullRequests(gh).get(9)).author, "ghost");
    assert.ok(gh.calls[0]!.args.includes("number=9"));
  });

  it("lists this repo's PRs that close an issue, in the order they closed, never another repo's (#100)", async () => {
    const pr = (number: number, state: string, closedAt: string | null, repo = "o/r") => ({
      number,
      state,
      closedAt,
      repository: { nameWithOwner: repo },
    });
    const nodes = [
      pr(14, "OPEN", null),
      pr(13, "OPEN", null),
      pr(9, "MERGED", "2026-01-02T00:00:00Z"),
      pr(12, "CLOSED", "2026-01-01T00:00:00Z"),
      pr(99, "MERGED", "2026-01-03T00:00:00Z", "stranger/r"),
    ];
    const issue = { closedByPullRequestsReferences: { nodes } };
    const gh = fakeGh(() => JSON.stringify({ data: { repository: { nameWithOwner: "o/r", issue } } }));
    const linked = await new GhPullRequests(gh).closing(2);
    assert.deepEqual(
      linked.map((pr) => [pr.number, pr.state]),
      [
        [12, "CLOSED"],
        [9, "MERGED"],
        [13, "OPEN"],
        [14, "OPEN"],
      ],
    );
    assert.ok(gh.calls[0]!.args.includes("number=2"));
    assert.match(gh.calls[0]!.args.at(-1)!, /includeClosedPrs: true/);
  });

  it("lists every changed path, with a moved file's old path", async () => {
    const gh = fakeGh(() => pages([{ filename: "a" }, { filename: "b", previous_filename: ".github/b" }]));
    assert.deepEqual(await new GhPullRequests(gh).files(9), ["a", "b", ".github/b"]);
    assert.deepEqual(gh.calls[0]!.args, ["repos/{owner}/{repo}/pulls/9/files?per_page=100", "--paginate", "--slurp"]);
  });

  it("turns on auto-merge with the one call that never merges at once", async () => {
    const gh = fakeGh((args) => (args[0] === "graphql" ? "{}" : JSON.stringify({ node_id: "PR_x" })));
    await new GhPullRequests(gh).enableAutoMerge(9);
    assert.deepEqual(gh.calls[0]!.args, ["repos/{owner}/{repo}/pulls/9"]);
    assert.deepEqual(gh.calls[1]!.args.slice(0, 4), ["graphql", "-f", "id=PR_x", "-f"]);
    assert.match(
      gh.calls[1]!.args[4]!,
      /enablePullRequestAutoMerge\(input: \{ pullRequestId: \$id, mergeMethod: SQUASH \}\)/,
    );
    assert.equal(gh.calls.length, 2);
  });
});

describe("GhBranchRules", () => {
  const requirements = (...rules: object[][]) => {
    const gh = fakeGh(() => pages(...rules));
    return { gh, result: new GhBranchRules(gh).requirements("release/1") };
  };
  const approvals = (count: number) => ({
    type: "pull_request",
    parameters: { required_approving_review_count: count },
  });
  const checks = (...names: string[]) => ({
    type: "required_status_checks",
    parameters: { required_status_checks: names.map((context) => ({ context, integration_id: 1 })) },
  });

  it("combines every ruleset on the branch, across pages: the most approvals and all the checks", async () => {
    const { gh, result } = requirements(
      [{ type: "deletion" }, approvals(1), checks("a", "b")],
      [approvals(0), checks("c")],
    );
    assert.deepEqual(await result, { approvals: 1, checks: ["a", "b", "c"] });
    assert.deepEqual(gh.calls[0]!.args, [
      "repos/{owner}/{repo}/rules/branches/release%2F1?per_page=100",
      "--paginate",
      "--slurp",
    ]);
  });

  it("requires nothing on a branch without rules", async () => {
    assert.deepEqual(await requirements([]).result, { approvals: 0, checks: [] });
  });
});

describe("GhActions", () => {
  it("dispatches on the default branch, with or without inputs", async () => {
    const gh = fakeGh();
    await new GhActions(gh, "trunk").dispatch("agent-pipeline.yml");
    await new GhActions(gh, "trunk").dispatch("agent-fix-conflicts.yml", { pr: "9" });
    assert.deepEqual(
      gh.calls.map((call) => call.input),
      ['{"ref":"trunk","inputs":{}}', '{"ref":"trunk","inputs":{"pr":"9"}}'],
    );
    assert.deepEqual(gh.calls[0]!.args, [
      "--method",
      "POST",
      "repos/{owner}/{repo}/actions/workflows/agent-pipeline.yml/dispatches",
      "--input",
      "-",
    ]);
  });

  it("lists runs for an event since a time, asking gh only for the fields it reads, one per line", async () => {
    const raw = (id: number, fork: string | null) => ({
      id,
      display_title: "t",
      url: `https://api.github.com/repos/o/r/actions/runs/${id}`,
      html_url: `https://github.com/o/r/actions/runs/${id}`,
      event: "pull_request",
      head_branch: "b",
      head_sha: "s",
      status: "completed",
      conclusion: "failure",
      run_attempt: 2,
      created_at: "c",
      repository: { full_name: "o/r" },
      head_repository: fork === null ? null : { full_name: fork },
      jobs_url: "unread",
    });
    const runPages = [{ workflow_runs: [raw(1, "o/r"), raw(2, "x/r")] }, { workflow_runs: [raw(3, null)] }];
    let printed = "";
    const gh = fakeGh((args) => (printed = runJq(args[args.indexOf("--jq") + 1]!, runPages)));
    const runs = await new GhActions(gh, "main").runs("agent-review.yml", "pull_request", "2026-01-01T00:00:00Z");
    assert.deepEqual(
      runs.map((run) => [run.id, run.fromFork]),
      [
        [1, false],
        [2, true],
        [3, true],
      ],
    );
    assert.deepEqual(runs[0], {
      id: 1,
      title: "t",
      url: "https://github.com/o/r/actions/runs/1",
      event: "pull_request",
      headBranch: "b",
      headSha: "s",
      fromFork: false,
      status: "completed",
      conclusion: "failure",
      attempt: 2,
      createdAt: "c",
    });
    assert.doesNotMatch(printed, /unread/);
    assert.deepEqual(gh.calls[0]!.args.slice(0, 3), [
      "repos/{owner}/{repo}/actions/workflows/agent-review.yml/runs?event=pull_request&created=%3E%3D2026-01-01T00%3A00%3A00Z&per_page=100",
      "--paginate",
      "--jq",
    ]);
    const ofBranch = fakeGh(() => "");
    await new GhActions(ofBranch, "main").runsFor("agent-review.yml", "claude/9-a&b");
    assert.equal(
      ofBranch.calls[0]!.args[0],
      "repos/{owner}/{repo}/actions/workflows/agent-review.yml/runs?branch=claude%2F9-a%26b&per_page=100",
    );
  });

  it("re-runs a run's failed jobs, and reads a branch's last commit time", async () => {
    const gh = fakeGh((args) =>
      args[0]?.includes("/commits/") ? JSON.stringify({ commit: { committer: { date: "d" } } }) : "",
    );
    await new GhActions(gh, "main").rerunFailed(7);
    assert.equal(await new GhActions(gh, "main").lastCommitAt("release/1"), "d");
    assert.deepEqual(
      gh.calls.map((call) => call.args),
      [
        ["--method", "POST", "repos/{owner}/{repo}/actions/runs/7/rerun-failed-jobs"],
        ["repos/{owner}/{repo}/commits/release%2F1"],
      ],
    );
  });
});

describe("ghGitHub", () => {
  it("builds every adapter over one gh", () =>
    assert.deepEqual(Object.keys(ghGitHub(fakeGh(), "main")).sort(), [
      "actions",
      "branchRules",
      "issueLabels",
      "issues",
      "pulls",
      "releases",
      "repoLabels",
      "timeline",
    ]));
});
