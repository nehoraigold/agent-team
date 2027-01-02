import type { PullRequests } from "../github/pull-requests.ts";
import type { ReleasePull, Releases } from "../github/releases.ts";
import { changelogSections } from "./changelog.ts";
import { isReleaseFile } from "./release-files.ts";
import { isHigher, parseVersion } from "./version.ts";

export interface ReadyRelease {
  /** The tag, such as v1.2.0. */
  readonly version: string;
  /** The version's CHANGELOG.md section. */
  readonly notes: string;
}

const BASE = "main";
const BRANCH = /^release\/(.+)$/;

/** Decides whether a release PR can be merged, and whether what the owner merged can be published. */
export class ReleaseChecks {
  private readonly releases: Releases;
  private readonly pulls: Pick<PullRequests, "files">;

  constructor(releases: Releases, pulls: Pick<PullRequests, "files">) {
    this.releases = releases;
    this.pulls = pulls;
  }

  /** Before the merge. Throws one error that lists every problem. */
  async beforeMerge(pull: ReleasePull): Promise<ReadyRelease> {
    return this.check(pull, pull.headSha, BASE, pull.open ? [] : ["it isn't open"]);
  }

  /** The same checks on the merge commit, and that the owner merged it. */
  async afterMerge(pull: ReleasePull): Promise<ReadyRelease> {
    if (!pull.merge) throw new Error(`PR #${pull.number} isn't merged, so there's nothing to publish.`);
    const { sha, by } = pull.merge;
    const merger = by === pull.repoOwner ? [] : [`${by} merged it, not the owner`];
    return this.check(pull, sha, `${sha}^`, merger);
  }

  /** commit: where the release's files are read. before: what main has without the PR. */
  private async check(pull: ReleasePull, commit: string, before: string, found: string[]): Promise<ReadyRelease> {
    const version = BRANCH.exec(pull.headRef)?.[1] ?? "";
    if (!parseVersion(version)) throw new Error(`PR #${pull.number}'s branch isn't named release/vX.Y.Z.`);
    const notes = changelogSections(await this.releases.fileAt("CHANGELOG.md", commit));
    const problems = [
      ...found,
      ...originProblems(pull),
      ...(await this.fileProblems(pull)),
      ...changelogProblems(notes, version),
      ...(await this.versionProblems(version, pull.merge?.sha)),
      ...(await this.missingProblems(pull, before)),
      ...((await this.releases.tagsAreProtected()) ? [] : ["no ruleset stops agents from creating or moving tags"]),
    ];
    if (problems.length > 0)
      throw new Error(`PR #${pull.number} can't be released:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
    return { version, notes: notes.get(version)! };
  }

  private async fileProblems({ number }: ReleasePull): Promise<string[]> {
    const others = (await this.pulls.files(number)).filter((path) => !isReleaseFile(path));
    return others.map((path) => `it changes ${path}, and a release PR changes only documentation`);
  }

  private async versionProblems(version: string, merged: string | undefined): Promise<string[]> {
    const parsed = parseVersion(version)!;
    const tags = await this.releases.tags();
    const own = tags.find((tag) => tag.name === version);
    const higher = tags.filter(({ name }) => {
      const other = parseVersion(name);
      return name !== version && other !== undefined && !isHigher(parsed, other);
    });
    return [
      ...(own && own.sha !== merged ? [`the tag ${version} already exists, on ${own.sha}`] : []),
      ...higher.map(({ name }) => `${version} isn't higher than ${name}`),
    ];
  }

  private async missingProblems({ headSha }: ReleasePull, before: string): Promise<string[]> {
    const missing = await this.releases.missingFrom(headSha, before);
    return missing.map((title) => `its branch doesn't have "${title}", which is on ${BASE}`);
  }
}

function originProblems(pull: ReleasePull): string[] {
  return [
    ...(pull.author === pull.repoOwner && !pull.fromFork ? [] : ["the owner didn't open it from this repo"]),
    ...(pull.base === BASE ? [] : [`it merges into ${pull.base}, not ${BASE}`]),
  ];
}

function changelogProblems(sections: ReadonlyMap<string, string>, version: string): string[] {
  const left = [...sections].filter(([heading, body]) => heading.startsWith("Unreleased") && body !== "");
  return [
    ...(sections.get(version) ? [] : [`CHANGELOG.md has no entries under "## ${version}"`]),
    ...left.map(([heading]) => `CHANGELOG.md still has entries under "## ${heading}"`),
  ];
}
