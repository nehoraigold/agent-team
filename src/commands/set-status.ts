import type { Actor } from "../catalog/catalog.ts";
import type { IssueLabels } from "../github/github.ts";
import type { StatusVocabulary } from "../status/status-vocabulary.ts";
import type { TransitionPolicy } from "../status/transition-policy.ts";
import { formatStatus } from "../status/status.ts";

export class SetStatusError extends Error {}

/** Moves an issue to a new status, if the transition rules allow it, in one request (CONTRACT.md §5.8). */
export class SetStatus {
  private readonly labels: IssueLabels;
  private readonly vocabulary: StatusVocabulary;
  private readonly policy: TransitionPolicy;

  constructor(labels: IssueLabels, vocabulary: StatusVocabulary, policy: TransitionPolicy) {
    this.labels = labels;
    this.vocabulary = vocabulary;
    this.policy = policy;
  }

  async run(issue: number, targetLabel: string, actor: Actor): Promise<string> {
    const target = this.vocabulary.parse(targetLabel);
    if (!target) throw new SetStatusError(`"${targetLabel}" isn't a status in this repo.`);
    const labels = await this.labels.list(issue);
    const current = this.currentStatus(issue, labels);
    if (current && formatStatus(current) === targetLabel) return `#${issue} is already "${targetLabel}".`;
    const verdict = this.policy.check(current, target, actor);
    if (!verdict.allowed) throw new SetStatusError(`#${issue}: ${verdict.reason}`);
    const kept = labels.filter((label) => !this.vocabulary.isStatusLabel(label));
    await this.labels.replace(issue, [...kept, targetLabel]);
    return `#${issue}: ${current ? `"${formatStatus(current)}"` : "no status"} → "${targetLabel}".`;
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
