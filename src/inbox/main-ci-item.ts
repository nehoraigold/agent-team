import type { CiRuns } from "./ci-runs.ts";
import type { InboxItem, InboxSource } from "./inbox.ts";

/** The default branch's CI, when its latest commit didn't pass. */
export class MainCiItem implements InboxSource {
  private readonly ciRuns: CiRuns;
  private readonly branch: string;

  constructor(ciRuns: CiRuns, branch: string) {
    this.ciRuns = ciRuns;
    this.branch = branch;
  }

  async items(): Promise<readonly InboxItem[]> {
    const run = await this.ciRuns.onBranch(this.branch);
    if (run?.status !== "completed" || run.conclusion === "success") return [];
    const todo = `Fix ${this.branch} (its CI run ended in ${run.conclusion})`;
    return [{ section: "failed CI", todo, title: run.title, url: run.url }];
  }
}
