import type { Stage } from "../catalog/catalog.ts";
import type { Team } from "../team/team.ts";
import { FIXED_STATUSES, STATES, formatStatus, parseStatus, type State, type Status } from "./status.ts";

/** The states an issue can have at a stage. One that ignores dependencies never waits for any, so it has no backlog. */
export const statesOf = (stage: Stage): readonly State[] =>
  stage.ignoresDependencies ? STATES.filter((state) => state !== "backlog") : STATES;

/** The statuses one team uses. "review: asking owner" reads like a status but isn't one, because "review" isn't a role. */
export class StatusVocabulary {
  private readonly states: ReadonlyMap<string, readonly State[]>;

  constructor(team: Team) {
    this.states = new Map(team.stages.map((stage) => [team.roleOf(stage).handle, statesOf(stage)]));
  }

  /** Every status label, in pipeline order, then the ones with no role. */
  all(): readonly Status[] {
    const byRole = [...this.states].flatMap(([handle, states]) =>
      states.map((state): Status => ({ kind: "role", handle, state })),
    );
    return [...byRole, ...FIXED_STATUSES.map((name): Status => ({ kind: "fixed", name }))];
  }

  /** The label as one of this team's statuses, or undefined. */
  parse(label: string): Status | undefined {
    const status = parseStatus(label);
    if (status?.kind === "role" && !this.states.get(status.handle)?.includes(status.state)) return undefined;
    return status;
  }

  /** The statuses among an issue's labels. */
  find(labels: readonly string[]): readonly Status[] {
    return labels.map((label) => this.parse(label)).filter((status) => status !== undefined);
  }

  isStatusLabel(label: string): boolean {
    return this.parse(label) !== undefined;
  }

  format(status: Status): string {
    return formatStatus(status);
  }
}
