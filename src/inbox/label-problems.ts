import type { IssueSummary } from "../github/issues.ts";
import { desiredLabels } from "../labels/desired-labels.ts";
import { DIGEST_TITLE } from "../protocol/protocol.ts";
import { StatusVocabulary } from "../status/status-vocabulary.ts";
import type { Team } from "../team/team.ts";

/** Finds what's wrong with an issue's labels: ones the protocol doesn't have, or not exactly one status. */
export class LabelProblems {
  private readonly known: ReadonlySet<string>;
  private readonly vocabulary: StatusVocabulary;

  constructor(team: Team) {
    this.known = new Set(desiredLabels(team).map((label) => label.name));
    this.vocabulary = new StatusVocabulary(team);
  }

  of(issue: IssueSummary): readonly string[] {
    // No stage works on the digest issue, so it has no status.
    if (issue.title === DIGEST_TITLE) return [];
    return [...this.statusProblems(issue.labels), ...this.unknownLabels(issue.labels)];
  }

  private statusProblems(labels: readonly string[]): readonly string[] {
    const statuses = labels.filter((label) => this.vocabulary.isStatusLabel(label));
    if (statuses.length === 1) return [];
    return [statuses.length === 0 ? "no status" : `${statuses.length} statuses: ${quoted(statuses)}`];
  }

  private unknownLabels(labels: readonly string[]): readonly string[] {
    const unknown = labels.filter((label) => !this.known.has(label));
    return unknown.length === 0 ? [] : [`not in the protocol: ${quoted(unknown)}`];
  }
}

const quoted = (labels: readonly string[]): string => labels.map((label) => `"${label}"`).join(", ");
