import { SetStatus } from "../commands/set-status.ts";
import { GhIssueLabels } from "../github/gh-issue-labels.ts";
import { StatusVocabulary } from "../status/status-vocabulary.ts";
import { TransitionPolicy } from "../status/transition-policy.ts";
import { UsageError, actorFrom, loadTeam } from "./environment.ts";
import { exitCodeOf, processIo, type Io } from "./io.ts";

const USAGE = 'Usage: set-status <issue number> "<status>"   for example: set-status 42 "architect: to do"';

export function main(args: readonly string[], io: Io): Promise<number> {
  return exitCodeOf(io, async () => {
    const [issueText, status, ...extra] = args;
    const issue = Number(issueText);
    if (!Number.isInteger(issue) || issue <= 0 || !status || extra.length > 0) throw new UsageError(USAGE);
    const team = await loadTeam(io.env, io.cwd);
    const command = new SetStatus(
      new GhIssueLabels(io.gh),
      new StatusVocabulary(team),
      new TransitionPolicy(team, team.catalog.transitions),
    );
    io.out(await command.run(issue, status, actorFrom(io.env)));
  });
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2), processIo());
