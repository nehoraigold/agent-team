import type { Stage } from "../catalog/catalog.ts";
import type { IssueSummary } from "../github/issues.ts";
import type { PullRequestSummary } from "../github/pull-requests.ts";
import { byPriority, openDependencyOf } from "../issues/issue-facts.ts";
import type { EngineContext } from "./context.ts";
import { earlyPr } from "./early-pr.ts";
import type { Gates } from "./gates.ts";
import { Intake } from "./intake.ts";
import { WipLimits } from "./wip.ts";

/** Whether a stage can take an issue from its "to do" now. later: it stays there until something else changes. */
export type Readiness =
  | { readonly kind: "ready" }
  | { readonly kind: "later" }
  | { readonly kind: "waits"; readonly on: number }
  | { readonly kind: "not signed off"; readonly gated: Stage };

/** One stage's "<handle>: to do" as it is now. It only reads: Claim acts on what it says. */
export class StageQueue {
  /** Most urgent first, then oldest. Empty while the stage may take nothing. */
  readonly issues: readonly IssueSummary[];
  private readonly context: EngineContext;
  private readonly gates: Gates;
  private readonly stage: Stage;
  private readonly prs: readonly PullRequestSummary[];
  private readonly open: ReadonlySet<number>;
  private readonly limits: WipLimits;

  private constructor(
    context: EngineContext,
    gates: Gates,
    stage: Stage,
    issues: readonly IssueSummary[],
    prs: readonly PullRequestSummary[],
  ) {
    this.context = context;
    this.gates = gates;
    this.stage = stage;
    this.prs = prs;
    this.open = new Set([...issues, ...prs].map((item) => item.number));
    this.limits = new WipLimits(context, stage, issues, prs);
    const queue = `${context.team.roleOf(stage).handle}: to do`;
    this.issues = this.atPrLimit(prs) ? [] : issues.filter((issue) => issue.labels.includes(queue)).sort(byPriority);
  }

  static async read(context: EngineContext, gates: Gates, stage: Stage): Promise<StageQueue> {
    const { issues, pulls } = context.github;
    return new StageQueue(context, gates, stage, ...(await Promise.all([issues.listOpen(), pulls.listOpen()])));
  }

  async readiness(issue: IssueSummary): Promise<Readiness> {
    const { log, owner, team } = this.context;
    if (!new Intake(team, owner).allows(issue.author)) {
      log(`#${issue.number} is from ${issue.author}, and this repo's intake takes only the owner's issues.`);
      return { kind: "later" };
    }
    const pr = earlyPr(this.context, issue.number, this.stage, this.prs);
    if (pr) {
      log(`#${issue.number} already has PR #${pr.number}.`);
      return { kind: "later" };
    }
    const waitingOn = this.stage.ignoresDependencies ? undefined : openDependencyOf(issue.body, this.open);
    if (waitingOn !== undefined) {
      log(`#${issue.number} waits on #${waitingOn}.`);
      return { kind: "waits", on: waitingOn };
    }
    if (!(await this.limits.admit(issue))) return { kind: "later" };
    const gated = await this.gates.blocker(issue.number, this.stage);
    return gated ? { kind: "not signed off", gated } : { kind: "ready" };
  }

  async hasReady(): Promise<boolean> {
    for (const issue of this.issues) if ((await this.readiness(issue)).kind === "ready") return true;
    return false;
  }

  private atPrLimit(prs: readonly PullRequestSummary[]): boolean {
    if (this.stage.wip !== "developer") return false;
    const { catalog } = this.context.team;
    const count = prs.filter((pr) => pr.author === catalog.trust.bot).length;
    if (count < catalog.limits.openAgentPrs) return false;
    this.context.log(
      `${count} agent PRs are open, the limit is ${catalog.limits.openAgentPrs}: leaving the queue alone.`,
    );
    return true;
  }
}
