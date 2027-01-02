import type { Command } from "./commands/command.ts";
import { dispatchPipeline, findConflicts, housekeeping, issueClosed } from "./commands/housekeeping.ts";
import { claim, finish, instructions, summarizeRun } from "./commands/issue-stage.ts";
import { plan, settings } from "./commands/plan.ts";
import { requireToken } from "./commands/require-token.ts";
import {
  checkPaths,
  checkVerdict,
  requireReviews,
  rerunReviews,
  reviewRounds,
  startReview,
} from "./commands/pull-request.ts";
import { resume } from "./commands/resume.ts";
import { UsageError } from "./environment.ts";
import { exitCodeOf, processIo, type Io } from "./io.ts";

/** Every step the workflows run. Each workflow step is one of these, so every decision has a unit test. */
export const COMMANDS: Readonly<Record<string, Command>> = {
  plan,
  "agent-settings": settings,
  claim,
  finish,
  "summarize-run": summarizeRun,
  "require-token": requireToken,
  instructions,
  "start-review": startReview,
  "check-paths": checkPaths,
  "check-verdict": checkVerdict,
  "require-reviews": requireReviews,
  "review-rounds": reviewRounds,
  "rerun-reviews": rerunReviews,
  housekeeping,
  "find-conflicts": findConflicts,
  "issue-closed": issueClosed,
  "dispatch-pipeline": dispatchPipeline,
  resume,
};

export function main(args: readonly string[], io: Io): Promise<number> {
  return exitCodeOf(io, async () => {
    const [name, ...rest] = args;
    const command = name === undefined ? undefined : COMMANDS[name];
    if (!command)
      throw new UsageError(`Usage: engine <command> [args]. Commands: ${Object.keys(COMMANDS).join(", ")}.`);
    return (await command(rest, io)) ?? 0;
  });
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2), processIo());
