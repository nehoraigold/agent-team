import type { BranchRequirements, BranchRules } from "./branch-rules.ts";
import type { GhApi } from "./gh-cli.ts";
import { ghList } from "./gh-pages.ts";

/**
 * A branch's rulesets, through the REST API. Classic branch protection isn't included: an agent's token can't read
 * it, so it counts as no protection.
 */
export class GhBranchRules implements BranchRules {
  private readonly gh: GhApi;

  constructor(gh: GhApi) {
    this.gh = gh;
  }

  async requirements(branch: string): Promise<BranchRequirements> {
    const path = `repos/{owner}/{repo}/rules/branches/${encodeURIComponent(branch)}?per_page=100`;
    const rules = await ghList(this.gh, path);
    // Several rulesets can apply to one branch, and GitHub enforces all of them.
    const parametersOf = (type: string) => rules.filter((rule) => rule.type === type).map((rule) => rule.parameters);
    return {
      approvals: Math.max(0, ...parametersOf("pull_request").map((p) => p.required_approving_review_count)),
      checks: parametersOf("required_status_checks").flatMap((p) =>
        p.required_status_checks.map((check: { context: string }) => check.context),
      ),
    };
  }
}
