import type { WorkflowRun } from "../github/actions.ts";
import type { PullRequestSummary } from "../github/pull-requests.ts";
import { REVIEW } from "../protocol/protocol.ts";

/** What a failed run was doing on its PR. */
export type RunKind = "review" | "feedback" | "conflict";

export interface JudgedRun {
  readonly run: WorkflowRun;
  readonly pr: number | undefined;
  /** "retry", or why not. */
  readonly verdict: string;
}

/**
 * Decides which failed PR runs to re-run: only the newest run for each PR, only while its work is still
 * needed, and at most `retries` times. Skipped runs are ignored: every label added to a PR creates one.
 */
export function judgeFailedRuns(
  runs: readonly WorkflowRun[],
  prs: readonly PullRequestSummary[],
  kind: RunKind,
  retries: number,
): JudgedRun[] {
  return judgeRuns(runs, prs, kind, retries).filter(({ run }) => run.conclusion === "failure");
}

/** Judges every run by the same rules, as if it had failed, so a caller can also ask about one still going. */
export function judgeRuns(
  runs: readonly WorkflowRun[],
  prs: readonly PullRequestSummary[],
  kind: RunKind,
  retries: number,
): JudgedRun[] {
  const counted = runs.filter((run) => run.conclusion !== "skipped").map((run) => ({ run, pr: prFor(run, prs, kind) }));
  const newest = new Map<number | undefined, number>();
  for (const { run, pr } of counted) newest.set(pr?.number, Math.max(newest.get(pr?.number) ?? 0, run.id));
  return counted.map(({ run, pr }) => ({
    run,
    pr: pr?.number,
    verdict: verdict(run, pr, newest.get(pr?.number)!, kind, retries),
  }));
}

function prFor(run: WorkflowRun, prs: readonly PullRequestSummary[], kind: RunKind): PullRequestSummary | undefined {
  if (kind === "conflict") {
    const number = Number(/PR #(\d+)$/.exec(run.title)?.[1]);
    return prs.find((pr) => pr.number === number);
  }
  return prs.find((pr) => pr.headRef === run.headBranch && !pr.fromFork && !run.fromFork);
}

function verdict(
  run: WorkflowRun,
  pr: PullRequestSummary | undefined,
  newest: number,
  kind: RunKind,
  retries: number,
): string {
  if (!pr) return "no open PR found for it";
  if (pr.fromFork) return "the PR comes from a fork";
  if (run.id !== newest) return "a newer run replaced it";
  if (run.attempt > retries) return `it reached the limit of ${retries} retries`;
  return workVerdict(run, pr, kind);
}

function workVerdict(run: WorkflowRun, pr: PullRequestSummary, kind: RunKind): string {
  const has = (label: string) => pr.labels.includes(label);
  if (kind === "review" && run.headSha !== pr.headSha) return "the PR has newer commits";
  if (kind === "review" && has(REVIEW.changesRequested)) return "a reviewer requested changes";
  if (kind === "feedback" && !has(REVIEW.changesRequested)) return `the PR no longer has "${REVIEW.changesRequested}"`;
  if (kind !== "conflict" && has(REVIEW.askingOwner)) return `the PR waits for the owner ("${REVIEW.askingOwner}")`;
  // A conflict fix also carries the owner's answer to the builder, which is work even without a conflict.
  const answered = has(REVIEW.changesRequested) && !has(REVIEW.askingOwner);
  if (kind === "conflict" && pr.mergeable !== "CONFLICTING" && !answered)
    return `the PR isn't reported as conflicting (${pr.mergeable})`;
  return "retry";
}
