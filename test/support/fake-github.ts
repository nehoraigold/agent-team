import type { Actions, WorkflowRun } from "../../src/github/actions.ts";
import type { BranchRequirements, BranchRules } from "../../src/github/branch-rules.ts";
import type { GitHub, IssueLabels, RepoLabels } from "../../src/github/github.ts";
import type { IssueSummary, Issues, Timeline, TimelineEvent } from "../../src/github/issues.ts";
import type { LinkedPullRequest, PullRequestSummary, PullRequests } from "../../src/github/pull-requests.ts";
import { FakeReleases } from "./fake-releases.ts";
import type { Label } from "../../src/labels/label.ts";

type IssueData = Omit<IssueSummary, "labels">;
type PrData = Omit<PullRequestSummary, "labels">;

/**
 * One in-memory GitHub behind every interface the engine uses. Label changes and comments land on the
 * timeline as `actor`, with times that only grow, so timeline rules see what really happened.
 */
export class FakeGitHub implements GitHub {
  actor = "github-actions[bot]";
  readonly labels = new Map<number, string[]>();
  readonly issueData = new Map<number, IssueData>();
  readonly prData = new Map<number, PrData>();
  readonly closedPrs: (LinkedPullRequest & { closes: readonly number[] })[] = [];
  readonly files = new Map<number, string[]>();
  readonly history = new Map<number, TimelineEvent[]>();
  readonly workflowRuns: (WorkflowRun & { workflow: string })[] = [];
  readonly dispatched: { workflow: string; inputs: Readonly<Record<string, string>> }[] = [];
  readonly reruns: number[] = [];
  readonly commitDates = new Map<string, string>();
  readonly repoLabelList: Label[] = [];
  /** Mergeable states that pulls.get returns in turn, per PR, before falling back to the PR's own. */
  readonly mergeableAnswers = new Map<number, PrData["mergeable"][]>();
  /** What each branch's rulesets require. Reading any other branch fails. */
  readonly branches = new Map<string, BranchRequirements>();
  readonly autoMerge: number[] = [];
  private tick = 0;

  addIssue(issue: Partial<IssueData> & { number: number; labels?: string[] }): this {
    const { labels = [], ...data } = issue;
    this.issueData.set(issue.number, {
      title: `Issue ${issue.number}`,
      url: `https://github.com/owner/repo/issues/${issue.number}`,
      author: "owner",
      body: "",
      open: true,
      ...data,
    });
    this.labels.set(issue.number, [...labels]);
    return this;
  }

  addPr(pr: Partial<PrData> & { number: number; labels?: string[]; files?: string[] }): this {
    const { labels = [], files = [], ...data } = pr;
    this.prData.set(pr.number, {
      title: `PR ${pr.number}`,
      url: `https://github.com/owner/repo/pull/${pr.number}`,
      author: "claude[bot]",
      draft: false,
      fromFork: false,
      headRef: `claude/${pr.number}-work`,
      baseRef: "main",
      headSha: "a".repeat(40),
      mergeable: "MERGEABLE",
      closes: [],
      ...data,
    });
    this.labels.set(pr.number, [...labels]);
    this.files.set(pr.number, files);
    return this;
  }

  /** Takes an open PR off the list of open ones, as closing or merging it does. */
  closePr(number: number, state: "CLOSED" | "MERGED" = "CLOSED"): this {
    this.closedPrs.push({ number, state, closes: this.prData.get(number)!.closes });
    this.prData.delete(number);
    return this;
  }

  labelsOf(number: number): string[] {
    return this.labels.get(number) ?? [];
  }

  eventsOf(number: number): TimelineEvent[] {
    return this.history.get(number) ?? [];
  }

  commentsOn(number: number): string[] {
    return this.eventsOf(number).flatMap((event) => (event.kind === "commented" ? [event.body!] : []));
  }

  /** Records a timeline event as if it had happened, for setting up history. */
  record(number: number, event: Omit<TimelineEvent, "at" | "actor"> & { actor?: string }): this {
    this.history.set(number, [...this.eventsOf(number), { actor: this.actor, ...event, at: this.now() }]);
    return this;
  }

  now(): string {
    return new Date(Date.UTC(2026, 0, 1) + ++this.tick * 1000).toISOString();
  }

  private setLabels(number: number, next: readonly string[]): void {
    const before = this.labelsOf(number);
    for (const label of before.filter((l) => !next.includes(l))) this.record(number, { kind: "unlabeled", label });
    for (const label of next.filter((l) => !before.includes(l))) this.record(number, { kind: "labeled", label });
    this.labels.set(number, [...next]);
  }

  private summary(number: number): IssueSummary {
    const data = this.issueData.get(number);
    if (!data) throw new Error(`HTTP 404: no issue #${number}`);
    return { ...data, labels: this.labelsOf(number) };
  }

  private pr(number: number): PullRequestSummary {
    const data = this.prData.get(number);
    if (!data) throw new Error(`HTTP 404: no PR #${number}`);
    return { ...data, labels: this.labelsOf(number) };
  }

  readonly issueLabels: IssueLabels = {
    list: async (issue) => this.labelsOf(issue),
    replace: async (issue, labels) => this.setLabels(issue, labels),
  };

  readonly repoLabels: RepoLabels = {
    list: async () => this.repoLabelList,
    create: async (label) => void this.repoLabelList.push(label),
    update: async (name, label) => {
      const index = this.repoLabelList.findIndex((existing) => existing.name.toLowerCase() === name.toLowerCase());
      this.repoLabelList[index] = label;
    },
  };

  readonly issues: Issues = {
    listOpen: async () => [...this.issueData.keys()].map((n) => this.summary(n)).filter((issue) => issue.open),
    get: async (issue) => this.summary(issue),
    comment: async (issue, body) => void this.record(issue, { kind: "commented", body }),
    addLabel: async (issue, label) => this.setLabels(issue, [...new Set([...this.labelsOf(issue), label])]),
    removeLabel: async (issue, label) =>
      this.setLabels(
        issue,
        this.labelsOf(issue).filter((l) => l !== label),
      ),
  };

  readonly timeline: Timeline = { events: async (issue) => this.eventsOf(issue) };

  readonly pulls: PullRequests = {
    listOpen: async () => [...this.prData.keys()].map((n) => this.pr(n)),
    get: async (pr) => {
      const next = this.mergeableAnswers.get(pr)?.shift();
      return next ? { ...this.pr(pr), mergeable: next } : this.pr(pr);
    },
    closing: async (issue) =>
      [
        ...this.closedPrs,
        ...[...this.prData.values()].map(({ number, closes }) => ({ number, closes, state: "OPEN" as const })),
      ].filter((pr) => pr.closes.includes(issue)),
    files: async (pr) => this.files.get(pr) ?? [],
    enableAutoMerge: async (pr) => void this.autoMerge.push(pr),
  };

  readonly releases = new FakeReleases();

  readonly branchRules: BranchRules = {
    requirements: async (branch) => {
      const requirements = this.branches.get(branch);
      if (!requirements) throw new Error(`HTTP 403: can't read the rules of ${branch}`);
      return requirements;
    },
  };

  readonly actions: Actions = {
    dispatch: async (workflow, inputs = {}) => void this.dispatched.push({ workflow, inputs }),
    runs: async (workflow, event, since) =>
      this.workflowRuns.filter((run) => run.workflow === workflow && run.event === event && run.createdAt >= since),
    runsFor: async (workflow, branch) =>
      this.workflowRuns.filter((run) => run.workflow === workflow && run.headBranch === branch),
    rerunFailed: async (run) => void this.reruns.push(run),
    lastCommitAt: async (branch) => this.commitDates.get(branch) ?? "2026-01-01T00:00:00Z",
  };
}
