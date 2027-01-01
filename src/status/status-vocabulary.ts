import type { Team } from "../team/team.ts";
import { FIXED_STATUSES, STATES, formatStatus, parseStatus, type Status } from "./status.ts";

/** The statuses one team uses. "review: asking owner" reads like a status but isn't one, because "review" isn't a role. */
export class StatusVocabulary {
  private readonly handles: ReadonlySet<string>;

  constructor(team: Team) {
    this.handles = new Set(team.stageRoles.map((role) => role.handle));
  }

  /** Every status label, in pipeline order, then the ones with no role. */
  all(): readonly Status[] {
    const byRole = [...this.handles].flatMap((handle) =>
      STATES.map((state): Status => ({ kind: "role", handle, state })),
    );
    return [...byRole, ...FIXED_STATUSES.map((name): Status => ({ kind: "fixed", name }))];
  }

  /** The label as one of this team's statuses, or undefined. */
  parse(label: string): Status | undefined {
    const status = parseStatus(label);
    if (status?.kind === "role" && !this.handles.has(status.handle)) return undefined;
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
