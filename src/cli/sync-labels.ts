import { SyncLabels } from "../commands/sync-labels.ts";
import { GhRepoLabels } from "../github/gh-repo-labels.ts";
import { desiredLabels } from "../labels/desired-labels.ts";
import { UsageError, loadTeam } from "./environment.ts";
import { exitCodeOf, processIo, type Io } from "./io.ts";

export function main(args: readonly string[], io: Io): Promise<number> {
  return exitCodeOf(io, async () => {
    if (args.length > 0) throw new UsageError("Usage: sync-labels   (takes no arguments)");
    const team = await loadTeam(io.env, io.cwd);
    const report = await new SyncLabels(new GhRepoLabels(io.gh)).run(desiredLabels(team));
    io.out(`Created ${report.created.length}, updated ${report.updated.length}, unchanged ${report.unchanged.length}.`);
    for (const name of report.created) io.out(`+ ${name}`);
    for (const name of report.updated) io.out(`~ ${name}`);
    if (report.unmanaged.length > 0) io.out(`Not managed by agent-team (left alone): ${report.unmanaged.join(", ")}`);
  });
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2), processIo());
