import type { RepoLabels } from "../github/github.ts";
import type { Label } from "../labels/label.ts";

export interface SyncReport {
  readonly created: readonly string[];
  readonly updated: readonly string[];
  readonly unchanged: readonly string[];
  /** Labels in the repo that the protocol doesn't manage. Never deleted: that's the owner's call. */
  readonly unmanaged: readonly string[];
}

/**
 * Makes the repo's labels match the protocol: creates missing ones, fixes colors and descriptions, and renames a
 * label the catalog gave a new name (its `formerly`), so the issues that had it keep it.
 */
export class SyncLabels {
  private readonly repo: RepoLabels;

  constructor(repo: RepoLabels) {
    this.repo = repo;
  }

  async run(desired: readonly Label[]): Promise<SyncReport> {
    const existing = new Map((await this.repo.list()).map((label) => [label.name.toLowerCase(), label]));
    const report = { created: [] as string[], updated: [] as string[], unchanged: [] as string[] };
    for (const label of desired) {
      const found = existing.get(label.name.toLowerCase());
      const former = label.formerly === undefined ? undefined : existing.get(label.formerly.toLowerCase());
      if (!found && former) {
        await this.repo.update(former.name, label);
        report.updated.push(`${label.name} (renamed from ${former.name})`);
        existing.delete(former.name.toLowerCase());
      } else if (!found) await this.repo.create(label).then(() => report.created.push(label.name));
      else if (differs(found, label))
        await this.repo.update(found.name, label).then(() => report.updated.push(label.name));
      else report.unchanged.push(label.name);
    }
    const managed = new Set(desired.map((label) => label.name.toLowerCase()));
    const unmanaged = [...existing.values()].filter((label) => !managed.has(label.name.toLowerCase()));
    return { ...report, unmanaged: unmanaged.map((label) => label.name) };
  }
}

function differs(a: Label, b: Label): boolean {
  return a.name !== b.name || a.color.toLowerCase() !== b.color.toLowerCase() || a.description !== b.description;
}
