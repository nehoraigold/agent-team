import { PublishRelease } from "../release/publish-release.ts";
import { ReleaseChecks } from "../release/release-checks.ts";
import { UsageError, positiveInt } from "./environment.ts";
import { exitCodeOf, processIo, type Io } from "./io.ts";

/** release check <pr>: whether the release PR can be merged. release publish <pr>: tags and releases what it merged. */
export function main(args: readonly string[], io: Io): Promise<number> {
  return exitCodeOf(io, async () => {
    const [action, prText, ...extra] = args;
    if (extra.length > 0 || (action !== "check" && action !== "publish"))
      throw new UsageError("Usage: release check|publish <PR number>");
    const pr = positiveInt(prText, "The PR");
    const { releases, pulls } = io.github;
    const checks = new ReleaseChecks(releases, pulls);
    if (action === "publish") return void io.out(`Published: ${await new PublishRelease(releases, checks).run(pr)}`);
    const { version } = await checks.beforeMerge(await releases.pull(pr));
    io.out(`PR #${pr} is ready. Merging it releases ${version}.`);
  });
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2), processIo());
