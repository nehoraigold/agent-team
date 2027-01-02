import { join } from "node:path";
import { main } from "../../src/cli/owner-inbox.ts";
import type { GitHub } from "../../src/github/github.ts";
import type { WorkflowRun } from "../../src/github/actions.ts";
import type { PullRequestSummary } from "../../src/github/pull-requests.ts";
import { OWNER } from "./engine.ts";
import type { FakeGitHub } from "./fake-github.ts";
import { fakeIo } from "./fakes.ts";
import { FIXTURES } from "./team.ts";

export const SHA = "a".repeat(40);
export const APPROVALS = ["review: qa approved", "review: architect approved", "review: security approved"];

export interface InboxRun {
  /** A fixture's name, or the path of a config file. */
  config?: string;
  args?: string[];
}

/** Runs bin/owner-inbox's main for the owner named "owner", against an in-memory GitHub. */
export async function runInbox(github: GitHub, { config = "backend", args = [OWNER] }: InboxRun = {}) {
  const path = config.includes("/") ? config : join(FIXTURES, `${config}.yml`);
  const io = fakeIo({ AGENT_TEAM_CONFIG: path }, github);
  const code = await main(args, io);
  return { code, lines: io.lines, errors: io.errors, items: io.lines.filter((line) => line.startsWith("- ")) };
}

export const issueUrl = (number: number): string => `https://github.com/owner/repo/issues/${number}`;
export const prUrl = (number: number): string => `https://github.com/owner/repo/pull/${number}`;
export const runUrl = (id: number): string => `https://github.com/owner/repo/actions/runs/${id}`;

type CiRun = WorkflowRun & { workflow: string };

/** A finished, successful ci.yml run on a PR's head commit, unless the fields say otherwise. */
export const prRun = (id: number, fields: Partial<CiRun> = {}): CiRun => ({
  id,
  workflow: "ci.yml",
  title: `Run ${id}`,
  url: runUrl(id),
  event: "pull_request",
  headBranch: "claude/9-work",
  headSha: SHA,
  fromFork: false,
  status: "completed",
  conclusion: "success",
  attempt: 1,
  createdAt: "2026-02-01T00:00:00Z",
  ...fields,
});

/** A finished, failed ci.yml run of a push to main, unless the fields say otherwise. */
export const mainRun = (id: number, fields: Partial<CiRun> = {}): CiRun =>
  prRun(id, { event: "push", headBranch: "main", conclusion: "failure", ...fields });

/** Adds PR #9: not a draft, approved by every reviewer of a repo without a UI, and with green CI. */
export function addReadyPr(
  github: FakeGitHub,
  fields: Partial<PullRequestSummary> & { labels?: string[]; files?: string[] } = {},
): FakeGitHub {
  github.addPr({ number: 9, labels: [...APPROVALS], ...fields });
  github.workflowRuns.push(prRun(100));
  return github;
}
