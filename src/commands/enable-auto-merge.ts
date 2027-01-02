import type { BranchRequirements, BranchRules } from "../github/branch-rules.ts";
import type { PullRequests } from "../github/pull-requests.ts";
import { REVIEWS_CHECK } from "../protocol/protocol.ts";

export class EnableAutoMergeError extends Error {}

/**
 * Turns on a PR's auto-merge, but only if its base branch makes the merge wait for an approval and for the
 * reviewers. Where it doesn't, GitHub would merge the PR as soon as it could, with nobody having looked (#20).
 */
export class EnableAutoMerge {
  private readonly pulls: Pick<PullRequests, "get" | "enableAutoMerge">;
  private readonly rules: BranchRules;

  constructor(pulls: Pick<PullRequests, "get" | "enableAutoMerge">, rules: BranchRules) {
    this.pulls = pulls;
    this.rules = rules;
  }

  /** Returns a one-line summary. Throws, naming everything that's missing, and then changes nothing. */
  async run(pr: number): Promise<string> {
    const { baseRef } = await this.pulls.get(pr);
    const missing = missingFrom(await this.rules.requirements(baseRef));
    if (missing.length > 0) {
      throw new EnableAutoMergeError(
        `Auto-merge stays off for PR #${pr}: no ruleset on \`${baseRef}\` requires ${missing.join(" or ")}. ` +
          "See setup step 4 in agent-team's CONTRACT.md §11.",
      );
    }
    await this.pulls.enableAutoMerge(pr);
    return `Auto-merge is on for PR #${pr}: it merges once \`${baseRef}\`'s requirements are met.`;
  }
}

function missingFrom({ approvals, checks }: BranchRequirements): string[] {
  return [
    ...(approvals > 0 ? [] : ["an approval"]),
    ...(checks.includes(REVIEWS_CHECK) ? [] : [`the check \`${REVIEWS_CHECK}\``]),
  ];
}
