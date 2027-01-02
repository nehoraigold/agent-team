import type { Releases } from "../github/releases.ts";
import type { ReleaseChecks } from "./release-checks.ts";

/** Publishes the version of a release PR that the owner merged. Running it again finishes what was interrupted. */
export class PublishRelease {
  private readonly releases: Releases;
  private readonly checks: ReleaseChecks;

  constructor(releases: Releases, checks: ReleaseChecks) {
    this.releases = releases;
    this.checks = checks;
  }

  /** Creates whatever is still missing of the tag and the release. Returns the release's page. */
  async run(pr: number): Promise<string> {
    const pull = await this.releases.pull(pr);
    const { version, notes } = await this.checks.afterMerge(pull);
    // The tag comes first, on the commit that was checked. Creating a release alone would tag main's tip.
    const tags = await this.releases.tags();
    if (!tags.some((tag) => tag.name === version))
      await this.releases.createTag({ name: version, sha: pull.merge!.sha });
    return (await this.releases.urlOf(version)) ?? (await this.releases.create(version, notes));
  }
}
