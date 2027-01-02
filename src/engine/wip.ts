import type { Stage } from "../catalog/catalog.ts";
import type { IssueSummary, TimelineEvent } from "../github/issues.ts";
import type { PullRequestSummary } from "../github/pull-requests.ts";
import { isUrgent } from "../issues/issue-facts.ts";
import { AREA_PLATFORM } from "../protocol/protocol.ts";
import type { EngineContext } from "./context.ts";

/** The started work the limits in catalog/limits.yml count. */
interface Usage {
  readonly developer: number;
  /** At the stage that claims. */
  readonly planning: number;
}

/**
 * The WIP limits for one claim (WORKFLOW.md, "Limits and recovery"). They hold back only new work: an issue no
 * stage but triage has worked on since it was triaged. Urgent and platform issues are always let in.
 */
export class WipLimits {
  private readonly context: EngineContext;
  private readonly stage: Stage;
  private readonly issues: readonly IssueSummary[];
  private readonly prs: readonly PullRequestSummary[];
  private readonly started = new Map<number, Promise<boolean>>();
  private counted?: Promise<Usage>;

  constructor(
    context: EngineContext,
    stage: Stage,
    issues: readonly IssueSummary[],
    prs: readonly PullRequestSummary[],
  ) {
    this.context = context;
    this.stage = stage;
    this.issues = issues;
    this.prs = prs;
  }

  /** Whether the stage may take this issue from its "to do" now. */
  async admit(issue: IssueSummary): Promise<boolean> {
    const { wip } = this.stage;
    if (wip === undefined || isUrgent(issue.labels) || this.isPlatform(issue) || (await this.hasStarted(issue)))
      return true;
    const { developer, planning } = this.context.team.catalog.limits;
    const usage = await (this.counted ??= this.usage());
    if (usage.developer < developer && (wip === "developer" || usage.planning < planning)) return true;
    const atStage = wip === "planning" ? `, ${this.stage.id} ${usage.planning}/${planning}` : "";
    this.context.log(`#${issue.number} waits for room: developer ${usage.developer}/${developer}${atStage}.`);
    return false;
  }

  private async usage(): Promise<Usage> {
    const { team } = this.context;
    const inPr = new Set(this.prs.flatMap((pr) => pr.closes));
    const agentPrs = this.prs.filter((pr) => pr.author === team.catalog.trust.bot).length;
    const building = team.stages.find((stage) => stage.wip === "developer")!;
    const toBuild = (await this.startedAt(building)).filter((issue) => !inPr.has(issue.number));
    return { developer: toBuild.length + agentPrs, planning: (await this.startedAt(this.stage)).length };
  }

  /** The stage's issues in "working", and those in "to do" that aren't new. */
  private async startedAt(stage: Stage): Promise<IssueSummary[]> {
    const { handle } = this.context.team.roleOf(stage);
    const started: IssueSummary[] = [];
    for (const issue of this.issues.filter((candidate) => !this.isPlatform(candidate))) {
      const working = issue.labels.includes(`${handle}: working`);
      if (working || (issue.labels.includes(`${handle}: to do`) && (await this.hasStarted(issue)))) started.push(issue);
    }
    return started;
  }

  private hasStarted(issue: IssueSummary): Promise<boolean> {
    const known = this.started.get(issue.number);
    if (known) return known;
    const { github, team } = this.context;
    const handles = team.stages.map((stage) => team.roleOf(stage).handle);
    const answer = github.timeline.events(issue.number).then((events) => startedSinceTriage(events, handles));
    this.started.set(issue.number, answer);
    return answer;
  }

  private isPlatform = (issue: IssueSummary): boolean => issue.labels.includes(AREA_PLATFORM);
}

/** Whether a stage after triage has worked on the issue since it was last triaged. handles: in pipeline order. */
export function startedSinceTriage(events: readonly TimelineEvent[], handles: readonly string[]): boolean {
  const [triage, ...later] = handles.map((handle) => `${handle}: working`);
  return events.reduce((started, { kind, label }) => {
    if (kind !== "labeled" || label === undefined) return started;
    return label === triage ? false : started || later.includes(label);
  }, false);
}
