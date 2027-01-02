import type { Role } from "../catalog/catalog.ts";
import type { PullRequests } from "../github/pull-requests.ts";
import { AREA_PLATFORM } from "../protocol/protocol.ts";
import { isProtectedPath } from "./paths.ts";

export type PathVerdict =
  { readonly allowed: true; readonly reason: string } | { readonly allowed: false; readonly reason: string };

/**
 * Whether a role may work on a PR, given the paths it changes. Only the owner's platform PRs may change a
 * protected path (.github/, .claude/ or the repo's "protected-paths"), and on them agents only review: a
 * builder never works on one.
 */
export class ProtectedPaths {
  private readonly pulls: PullRequests;
  private readonly owner: string;
  private readonly patterns: readonly string[];

  /** patterns: the repo's protected paths (Team.protectedPaths). */
  constructor(pulls: PullRequests, owner: string, patterns: readonly string[]) {
    this.pulls = pulls;
    this.owner = owner;
    this.patterns = patterns;
  }

  async check(pr: number, role: Role): Promise<PathVerdict> {
    const files = await this.pulls.files(pr);
    const touched = files.filter((path) => isProtectedPath(path, this.patterns));
    if (touched.length === 0) return { allowed: true, reason: `PR #${pr} changes no protected path.` };
    const summary = await this.pulls.get(pr);
    if (summary.author === this.owner && summary.labels.includes(AREA_PLATFORM) && !role.builds) {
      return { allowed: true, reason: `Platform PR from the owner: the ${role.title} may review it.` };
    }
    return {
      allowed: false,
      reason: `PR #${pr} changes protected paths (${touched.join(", ")}), which only the platform engineer may change. Skipping the ${role.title}.`,
    };
  }
}
