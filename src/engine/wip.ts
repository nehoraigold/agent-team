import type { Limits, Stage } from "../catalog/catalog.ts";
import type { IssueSummary } from "../github/issues.ts";
import type { PullRequestSummary } from "../github/pull-requests.ts";
import { dependenciesOf, isUrgent, byPriority } from "../issues/issue-facts.ts";
import { AREA_PLATFORM } from "../protocol/protocol.ts";
import type { Status } from "../status/status.ts";
import type { StatusVocabulary } from "../status/status-vocabulary.ts";
import type { Team } from "../team/team.ts";

/** Open work the limits count, per limit in catalog/limits.yml. */
export interface Usage {
  developer: number;
  /** Issues in "developer: to do": waiting for the developer. */
  waiting: number;
  /** Per stage id with wip: planning. */
  planning: Record<string, number>;
}

export interface Admission {
  readonly issue: number;
  readonly status: string;
}

/** The WIP rules (WORKFLOW.md, "Limits and recovery"): which backlog issues may move to "to do" now. */
export class WipRules {
  private readonly team: Team;
  private readonly vocabulary: StatusVocabulary;
  private readonly limits: Limits;
  private readonly agent: string;

  constructor(team: Team, vocabulary: StatusVocabulary) {
    this.team = team;
    this.vocabulary = vocabulary;
    this.limits = team.catalog.limits;
    this.agent = team.catalog.trust.bot;
  }

  usage(issues: readonly IssueSummary[], prs: readonly PullRequestSummary[]): Usage {
    const inPr = new Set(prs.flatMap((pr) => pr.closes));
    const counted = issues.filter((issue) => !this.isPlatform(issue) && this.isActionable(issue, issues, prs));
    const building = counted.filter((issue) => this.stageOf(issue)?.wip === "developer" && this.isActive(issue));
    const unmatched = building.filter((issue) => !inPr.has(issue.number));
    const planning: Record<string, number> = {};
    for (const stage of this.team.stages.filter((candidate) => candidate.wip === "planning")) {
      planning[stage.id] = counted.filter((issue) => this.stageOf(issue) === stage && this.isActive(issue)).length;
    }
    return {
      developer: unmatched.length + prs.filter((pr) => pr.author === this.agent).length,
      waiting: building.filter((issue) => this.state(issue) === "to do").length,
      planning,
    };
  }

  /** eventIssue: the issue just sent to backlog, which is let in if there's room even above the minimum. */
  admissions(issues: readonly IssueSummary[], prs: readonly PullRequestSummary[], eventIssue?: number): Admission[] {
    const usage = this.usage(issues, prs);
    const open = eventIssue !== undefined || usage.waiting < this.limits.readyMinimum;
    const candidates = issues
      .filter((issue) => this.state(issue) === "backlog")
      .filter((issue) =>
        eventIssue !== undefined ? issue.number === eventIssue : this.isActionable(issue, issues, prs),
      )
      .sort(byPriority);
    const admitted: Admission[] = [];
    for (const issue of candidates) {
      const stage = this.stageOf(issue)!;
      const jumpsQueue = isUrgent(issue.labels) || this.isPlatform(issue);
      if (!jumpsQueue && !(open && this.hasRoom(usage, stage))) continue;
      admitted.push({ issue: issue.number, status: `${this.team.roleOf(stage).handle}: to do` });
      if (!this.isPlatform(issue)) this.take(usage, stage);
    }
    return admitted;
  }

  line(usage: Usage): string {
    const planning = Object.entries(usage.planning).map(([id, count]) => `${id} ${count}/${this.limits.planning}`);
    const developer = `developer ${usage.developer}/${this.limits.developer} (${usage.waiting} waiting)`;
    return `WIP: ${[developer, ...planning].join(", ")}`;
  }

  private hasRoom(usage: Usage, stage: Stage): boolean {
    if (stage.wip === undefined) return true;
    if (usage.developer >= this.limits.developer) return false;
    return stage.wip === "developer" || usage.planning[stage.id]! < this.limits.planning;
  }

  private take(usage: Usage, stage: Stage): void {
    if (stage.wip === "developer") usage.developer++;
    else if (stage.wip === "planning") usage.planning[stage.id]!++;
  }

  private isActionable(
    issue: IssueSummary,
    issues: readonly IssueSummary[],
    prs: readonly PullRequestSummary[],
  ): boolean {
    const state = this.state(issue);
    if (state === "asking owner" || state === "blocked") return false;
    const open = new Set([...issues, ...prs].map((item) => item.number));
    return !dependenciesOf(issue.body).some((dependency) => open.has(dependency));
  }

  /** Only for an issue at a stage, which always has a state. */
  private isActive = (issue: IssueSummary): boolean => ["to do", "working"].includes(this.state(issue)!);

  private isPlatform(issue: IssueSummary): boolean {
    const stage = this.stageOf(issue);
    return issue.labels.includes(AREA_PLATFORM) || (stage !== undefined && this.team.roleOf(stage).local);
  }

  private status(issue: IssueSummary): Status | undefined {
    return this.vocabulary.find(issue.labels)[0];
  }

  private state(issue: IssueSummary): string | undefined {
    const status = this.status(issue);
    return status?.kind === "role" ? status.state : undefined;
  }

  private stageOf(issue: IssueSummary): Stage | undefined {
    const status = this.status(issue);
    return status?.kind === "role" ? this.team.stageOf(status.handle) : undefined;
  }
}
