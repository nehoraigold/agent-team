import { MoveConditions } from "../commands/move-conditions.ts";
import { SetStatus } from "../commands/set-status.ts";
import { StatusVocabulary } from "../status/status-vocabulary.ts";
import { TransitionPolicy } from "../status/transition-policy.ts";
import { UsageError, actorFrom, loadTeam, roleHandleFrom } from "./environment.ts";
import { exitCodeOf, processIo, type Io } from "./io.ts";

const USAGE =
  'Usage: set-status <issue number> "<status>" [--reason "<why>"]   for example: set-status 42 "architect: to do"';

export function main(args: readonly string[], io: Io): Promise<number> {
  return exitCodeOf(io, async () => {
    const [issueText, status, ...rest] = args;
    const issue = Number(issueText);
    const reason = rest[0] === "--reason" && rest.length === 2 ? rest[1] : undefined;
    if (!Number.isInteger(issue) || issue <= 0 || !status || (rest.length > 0 && reason === undefined))
      throw new UsageError(USAGE);
    const team = await loadTeam(io.env, io.cwd);
    const command = new SetStatus(
      io.github.issueLabels,
      new StatusVocabulary(team),
      new TransitionPolicy(team, team.catalog.transitions),
      new MoveConditions(io.github),
      (handle) => team.headerOf(handle),
    );
    io.out(
      await command.run(issue, status, { actor: actorFrom(io.env), handle: roleHandleFrom(io.env, team) }, reason),
    );
  });
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2), processIo());
