import type { PullRequestSummary } from "../github/pull-requests.ts";
import { isBranchFor } from "../protocol/protocol.ts";

const PRIORITIES = ["P0", "P1", "P2", "P3"];

/** The issues named in "Depends on: #N" lines of an issue body. */
export function dependenciesOf(body: string): readonly number[] {
  return body
    .split("\n")
    .filter((line) => /^\s*depends on:/i.test(line))
    .flatMap((line) => [...line.matchAll(/#(\d+)/g)].map((match) => Number(match[1])));
}

/** The first issue or PR on the body's "Depends on:" lines that is open, or undefined if the issue waits on none. */
export const openDependencyOf = (body: string, open: ReadonlySet<number>): number | undefined =>
  dependenciesOf(body).find((dependency) => open.has(dependency));

/** 0 for P0 through 3 for P3, and 4 for no priority, so sorting puts the most urgent first. */
export function priorityRank(labels: readonly string[]): number {
  const index = PRIORITIES.findIndex((priority) => labels.includes(priority));
  return index === -1 ? PRIORITIES.length : index;
}

export const isUrgent = (labels: readonly string[]): boolean => priorityRank(labels) <= 1;

/** Most urgent first, then oldest. */
export function byPriority<T extends { number: number; labels: readonly string[] }>(a: T, b: T): number {
  return priorityRank(a.labels) - priorityRank(b.labels) || a.number - b.number;
}

/** Whether a PR is for an issue: it says it closes it, or its branch is the one an agent uses for it. */
export const isPrFor = (pr: PullRequestSummary, issue: number): boolean =>
  pr.closes.includes(issue) || (!pr.fromFork && isBranchFor(pr.headRef, issue));
