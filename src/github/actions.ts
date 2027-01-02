export interface WorkflowRun {
  readonly id: number;
  readonly title: string;
  readonly event: string;
  readonly headBranch: string;
  readonly headSha: string;
  readonly fromFork: boolean;
  readonly status: string;
  readonly conclusion: string | null;
  readonly attempt: number;
  /** ISO 8601. */
  readonly createdAt: string;
}

/** GitHub Actions in the calling repo. Workflows are named by file, such as agent-pipeline.yml. */
export interface Actions {
  /** Starts a workflow_dispatch run on the default branch. */
  dispatch(workflow: string, inputs?: Readonly<Record<string, string>>): Promise<void>;
  runs(workflow: string, event: string, since: string): Promise<readonly WorkflowRun[]>;
  /** Every run for the branch, however old. */
  runsFor(workflow: string, branch: string): Promise<readonly WorkflowRun[]>;
  rerunFailed(run: number): Promise<void>;
  /** When the branch's latest commit was made, ISO 8601. */
  lastCommitAt(branch: string): Promise<string>;
}
