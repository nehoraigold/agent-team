import type { Actor } from "../catalog/actors.ts";
import type { IssueLabels } from "../github/github.ts";
import { AUTOMATION } from "../protocol/protocol.ts";
import type { StatusVocabulary } from "../status/status-vocabulary.ts";
import type { TransitionPolicy } from "../status/transition-policy.ts";
import { formatStatus, type Status } from "../status/status.ts";
import { startsFromOwn } from "../status/transition-space.ts";
import type { MoveConditions } from "./move-conditions.ts";

export class SetStatusError extends Error {}

/** Who asks for the move. handle is the calling agent's role, which may move only its own issues or file new ones. */
export interface Caller {
  readonly actor: Actor;
  readonly handle?: string;
}

/**
 * Moves an issue to a new status, if the transition rules allow it and what the move requires is met, in one
 * request (CONTRACT.md §5.8).
 */
export class SetStatus {
  private readonly labels: IssueLabels;
  private readonly vocabulary: StatusVocabulary;
  private readonly policy: TransitionPolicy;
  private readonly conditions: MoveConditions;
  private readonly headerOf: (handle: string) => string;

  /** headerOf names a role's comments by its handle, for a reason posted on the issue. */
  constructor(
    labels: IssueLabels,
    vocabulary: StatusVocabulary,
    policy: TransitionPolicy,
    conditions: MoveConditions,
    headerOf: (handle: string) => string,
  ) {
    this.labels = labels;
    this.vocabulary = vocabulary;
    this.policy = policy;
    this.conditions = conditions;
    this.headerOf = headerOf;
  }

  async run(issue: number, targetLabel: string, { actor, handle }: Caller, reason?: string): Promise<string> {
    const target = this.vocabulary.parse(targetLabel);
    if (!target) throw new SetStatusError(`"${targetLabel}" isn't a status in this repo.`);
    const labels = await this.labels.list(issue);
    const current = this.currentStatus(issue, labels);
    if (current && formatStatus(current) === targetLabel) return `#${issue} is already "${targetLabel}".`;
    const from = current ? formatStatus(current) : "none";
    if (actor === "agent" && handle !== undefined && !startsFromOwn(handle, from))
      throw new SetStatusError(`#${issue}: the ${handle} may move only its own issues, not one in "${from}".`);
    const verdict = this.policy.check(current, target, actor);
    if (!verdict.allowed) throw new SetStatusError(`#${issue}: ${verdict.reason}`);
    await this.conditions.meet(issue, verdict.requires, reason, this.author(current));
    const kept = labels.filter((label) => !this.vocabulary.isStatusLabel(label));
    await this.labels.replace(issue, [...kept, targetLabel]);
    return `#${issue}: ${current ? `"${formatStatus(current)}"` : "no status"} → "${targetLabel}".`;
  }

  /** Whose reason it is: the role that holds the issue, or the automation. */
  private author(current: Status | undefined): string {
    return current?.kind === "role" ? this.headerOf(current.handle) : AUTOMATION;
  }

  private currentStatus(issue: number, labels: readonly string[]) {
    const statuses = this.vocabulary.find(labels);
    if (statuses.length > 1) {
      const names = statuses.map((status) => `"${formatStatus(status)}"`).join(", ");
      throw new SetStatusError(`#${issue} has ${statuses.length} statuses (${names}). Leave it one, then retry.`);
    }
    return statuses[0];
  }
}
