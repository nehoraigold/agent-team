import { join } from "node:path";
import { parseArgs } from "node:util";
import type { RepoFiles } from "../config/repo-files.ts";
import { CONFIG_PATH } from "../config/config-sources.ts";
import { LoadInstructions } from "../engine/instructions.ts";
import { ClaudeReviewer } from "../replay/claude-reviewer.ts";
import { GitSnapshots } from "../replay/git-snapshots.ts";
import { loadCases } from "../replay/load-cases.ts";
import { ReplayReviews } from "../replay/replay-reviews.ts";
import { ROOT } from "../root.ts";
import { UsageError, loadTeam, positiveInt } from "./environment.ts";
import { exitCodeOf, processIo, type Io } from "./io.ts";
import { readIfThere } from "./read-if-there.ts";

const CASES = join(ROOT, "evals", "reviews.yml");

/**
 * replay-reviews [--run] [--passes <n>] [--only <pr>,...]: reviews past PRs again with the instructions in this
 * checkout. Without --run it only says what it would do, because each review costs money.
 */
export function main(args: readonly string[], io: Io, casesFile = CASES): Promise<number> {
  return exitCodeOf(io, async () => {
    const { run, passes, only } = optionsFrom(args);
    const all = await loadCases(casesFile);
    const unknown = only?.find((pr) => !all.cases.some((reviewCase) => reviewCase.pr === pr));
    if (unknown !== undefined) throw new UsageError(`No case replays PR #${unknown}.`);
    const cases = all.cases.filter(({ pr }) => only?.includes(pr) ?? true);
    const reviews = cases.length * all.reviewers.length * passes;
    io.out(`${reviews} reviews: ${cases.length} PRs, by ${all.reviewers.join(" and ")}, ${passes} times.`);
    if (!run) return void io.out("Nothing ran. Add --run to start them: each costs money, $3 at most.");
    // The instructions under test are this checkout's, never the default branch's.
    const team = await loadTeam({ ...io.env, AGENT_TEAM_CONFIG: join(ROOT, CONFIG_PATH) }, ROOT);
    const files: RepoFiles = { read: (path) => readIfThere(join(ROOT, path)) };
    const reviewer = new ClaudeReviewer(new LoadInstructions(ROOT, files, team), team, io.env);
    await new ReplayReviews(new GitSnapshots(io.cwd), reviewer, io.out).run({ ...all, cases }, passes);
  });
}

function optionsFrom(args: readonly string[]) {
  const options = { run: { type: "boolean" }, passes: { type: "string" }, only: { type: "string" } } as const;
  const { values } = parseArgs({ args: [...args], options });
  return {
    run: values.run === true,
    passes: positiveInt(values.passes ?? "1", "--passes"),
    only: values.only?.split(",").map((pr) => positiveInt(pr, "Each PR in --only")),
  };
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2), processIo());
