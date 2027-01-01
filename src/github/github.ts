import type { Label } from "../labels/label.ts";

/** An issue's labels on GitHub. */
export interface IssueLabels {
  list(issue: number): Promise<readonly string[]>;
  /** Replaces the whole set in one request, so no moment exists with the status missing. */
  replace(issue: number, labels: readonly string[]): Promise<void>;
}

/** The repo's label definitions on GitHub. */
export interface RepoLabels {
  list(): Promise<readonly Label[]>;
  create(label: Label): Promise<void>;
  /** Changes the label GitHub knows as existingName (names are case-insensitive there) to match label. */
  update(existingName: string, label: Label): Promise<void>;
}
