import { CONFIG_PATH } from "../config/config-sources.ts";
import { CiRuns } from "../inbox/ci-runs.ts";
import { formatInbox } from "../inbox/format-inbox.ts";
import type { InboxSource } from "../inbox/inbox.ts";
import { IssueItems } from "../inbox/issue-items.ts";
import { MainCiItem } from "../inbox/main-ci-item.ts";
import { PullRequestItems } from "../inbox/pull-request-items.ts";
import { Questions } from "../inbox/questions.ts";
import type { Team } from "../team/team.ts";
import { UsageError, loadTeam } from "./environment.ts";
import { defaultBranch, exitCodeOf, processIo, type Io } from "./io.ts";

/** Prints everything that waits on the owner. Any failed read prints no list: a partial one would look complete. */
export function main(args: readonly string[], io: Io): Promise<number> {
  return exitCodeOf(io, async () => {
    const [owner, ...extra] = args;
    if (!owner || extra.length > 0) throw new UsageError("Usage: owner-inbox <owner's login>");
    const sources = sourcesFor(await loadTeam(io.env, io.cwd), owner, io);
    const items = await Promise.all(sources.map((source) => source.items()));
    for (const line of formatInbox(items.flat())) io.out(line);
  });
}

function sourcesFor(team: Team, owner: string, io: Io): readonly InboxSource[] {
  const { issues, pulls, timeline, actions } = io.github;
  const { bot, engine } = team.catalog.trust;
  const questions = new Questions(timeline, new Set([bot, engine, owner]));
  const ciRuns = new CiRuns(actions, ciWorkflow(team));
  return [
    new IssueItems(issues, questions, team),
    new PullRequestItems({ pulls, timeline, questions, ciRuns }, team, owner),
    new MainCiItem(ciRuns, defaultBranch(io.env)),
  ];
}

function ciWorkflow(team: Team): string {
  const workflow = team.config.ci?.workflow;
  if (!workflow) throw new UsageError(`${CONFIG_PATH} sets no ci.workflow, so there are no CI results to read.`);
  return workflow;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2), processIo());
