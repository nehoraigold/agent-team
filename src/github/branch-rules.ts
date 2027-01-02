export interface BranchRequirements {
  /** How many approvals a PR needs. 0 when no rule asks for any. */
  readonly approvals: number;
  /** The exact names of the required checks. */
  readonly checks: readonly string[];
}

export interface BranchRules {
  /** What the active rulesets require on a branch. Throws if they can't be read. */
  requirements(branch: string): Promise<BranchRequirements>;
}
