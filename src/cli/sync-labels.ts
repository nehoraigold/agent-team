import { SyncLabels } from "../commands/sync-labels.ts";
import { desiredLabels } from "../labels/desired-labels.ts";
import type { Team } from "../team/team.ts";
import { UsageError, loadTeam } from "./environment.ts";
import { exitCodeOf, processIo, type Io } from "./io.ts";

export function main(args: readonly string[], io: Io): Promise<number> {
  return exitCodeOf(io, async () => {
    if (args.length > 0) throw new UsageError("Usage: sync-labels   (takes no arguments)");
    await syncLabels(await loadTeam(io.env, io.cwd), io);
  });
}

/** Creates and fixes the labels the team needs, and prints what changed. */
export async function syncLabels(team: Team, io: Io): Promise<void> {
  const report = await new SyncLabels(io.github.repoLabels).run(desiredLabels(team));
  io.out(`Created ${report.created.length}, updated ${report.updated.length}, unchanged ${report.unchanged.length}.`);
  for (const name of report.created) io.out(`+ ${name}`);
  for (const name of report.updated) io.out(`~ ${name}`);
  if (report.unmanaged.length > 0) io.out(`Not managed by agent-team (left alone): ${report.unmanaged.join(", ")}`);
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2), processIo());
