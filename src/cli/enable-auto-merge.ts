import { EnableAutoMerge } from "../commands/enable-auto-merge.ts";
import { UsageError, positiveInt } from "./environment.ts";
import { exitCodeOf, processIo, type Io } from "./io.ts";

const USAGE = "Usage: enable-auto-merge <PR number>   for example: enable-auto-merge 42";

export function main(args: readonly string[], io: Io): Promise<number> {
  return exitCodeOf(io, async () => {
    if (args.length !== 1) throw new UsageError(USAGE);
    const pr = positiveInt(args[0], "The PR");
    io.out(await new EnableAutoMerge(io.github.pulls, io.github.branchRules).run(pr));
  });
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2), processIo());
