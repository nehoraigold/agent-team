import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, it } from "node:test";
import { setTimeout } from "node:timers/promises";
import { main } from "../../src/cli/replay-reviews.ts";
import { GitSnapshots } from "../../src/replay/git-snapshots.ts";
import type { Reviewer } from "../../src/replay/replay.ts";
import { ReplayReviews } from "../../src/replay/replay-reviews.ts";
import { fakeIo } from "../support/fakes.ts";
import { ROOT } from "../support/team.ts";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();

/** A clone that doesn't have PR #9's commit yet: the PR adds new.txt, and main has moved on since. */
async function cloneWithPr(): Promise<{ clone: string; head: string }> {
  const origin = await mkdtemp(join(tmpdir(), "origin-"));
  const commit = async (file: string) => {
    await writeFile(join(origin, file), `${file}\n`);
    git(origin, "add", ".");
    git(origin, "commit", "-qm", file);
  };
  git(origin, "init", "-q", "-b", "main");
  await commit("old.txt");
  git(origin, "switch", "-qc", "pr");
  await commit("new.txt");
  const head = git(origin, "rev-parse", "HEAD");
  git(origin, "update-ref", "refs/pull/9/head", head);
  git(origin, "switch", "-q", "main");
  await commit("later.txt");
  git(origin, "branch", "-qD", "pr");
  const clone = await mkdtemp(join(tmpdir(), "clone-"));
  // Without --no-local, git copies every object, the PR's too.
  git(clone, "clone", "-q", "--no-local", origin, ".");
  return { clone, head };
}

const answer = (blocking: object[]) =>
  JSON.stringify({ num_turns: 4, total_cost_usd: 0.5, structured_output: { verdict: "approved", blocking } });

/** Runs the command on one case, with a fake claude that gives the result. */
async function replay(args: string[], result: string, exit = "0") {
  const { clone, head } = await cloneWithPr();
  const log = join(clone, "calls.jsonl");
  const cases = join(clone, "cases.yml");
  const finds = `[{ what: It breaks, by: [architect, qa-engineer], in: new, words: breaks, said: [] }]`;
  const known = `{ pr: 9, title: Add a file, head: ${head}, finds: ${finds} }`;
  await writeFile(cases, `reviewers: [architect, qa-engineer]\ncases: [${known}]\n`);
  await writeFile(log, "");
  const env = {
    PATH: `${join(ROOT, "test", "support", "fake-claude")}${delimiter}${process.env.PATH}`,
    GH_TOKEN: "secret",
    GITHUB_TOKEN: "secret",
    FAKE_CLAUDE_LOG: log,
    FAKE_CLAUDE_RESULT: result,
    FAKE_CLAUDE_EXIT: exit,
  };
  const io = fakeIo(env, undefined, clone);
  const code = await main(args, io, cases);
  const calls = (await readFile(log, "utf8"))
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  return { code, lines: io.lines, errors: io.errors, calls };
}

describe("replay-reviews", () => {
  it("only says what it would run, without --run", async () => {
    const { code, lines, calls } = await replay(["--passes", "2"], "");
    assert.deepEqual([code, calls], [0, []]);
    assert.deepEqual(lines, [
      "4 reviews: 1 PRs, by architect and qa-engineer, 2 times.",
      "Nothing ran. Add --run to start them: each costs money, $3 at most.",
    ]);
  });

  it("scores each review and sums each pass", async () => {
    const found = { file: "new.txt", problem: "It breaks" };
    const extra = { file: "old.txt", problem: "Too\nshort" };
    const { code, lines, calls } = await replay(["--run", "--passes", "2", "--only", "9"], answer([found, extra]));
    assert.equal(code, 0);
    assert.equal(calls.length, 4);
    const pass = [
      "#9 architect: found 1 of 1, 1 extra, 4 turns, $0.50",
      "  extra: old.txt: Too short",
      "#9 qa-engineer: found 1 of 1, 1 extra, 4 turns, $0.50",
      "  extra: old.txt: Too short",
    ];
    const total = (n: number) => `Pass ${n} of 2: found 2 of 2, 2 extra, 8 turns, $1.00`;
    assert.deepEqual(lines.slice(1), [...pass, total(1), ...pass, total(2)]);
  });

  it("gives the agent the diff, the repo and its instructions, but nothing that reaches GitHub", async () => {
    const { calls } = await replay(["--run"], answer([]));
    const { args, files, repo, tokens } = calls.find((call) => call.args[1].includes("You are the architect"));
    assert.deepEqual(files, ["change.diff", "repo", "trusted"]);
    assert.deepEqual(repo, ["new.txt", "old.txt"], "the PR's files, with no .git");
    assert.deepEqual(tokens, [null, null]);
    for (const flag of ["--restricted", "--safe-mode", "--strict-mcp-config"]) assert.ok(args.includes(flag), flag);
    assert.equal(args[args.indexOf("--tools") + 1], "Read,Grep,Glob");
    assert.equal(args[args.indexOf("--max-budget-usd") + 1], "3");
    assert.ok(!args.some((arg: string) => /allowedTools|permission-mode|mcp-config=/.test(arg)));
    assert.match(args[1], /in this order: role\.md, role-addon\.md, WORKFLOW\.md, team\.yml, CLAUDE\.md\./);
  });

  it("reports a missed item, and a review that gave no verdict", async () => {
    const limit = JSON.stringify({ subtype: "error_max_turns", num_turns: 80, total_cost_usd: 2 });
    const { lines } = await replay(["--run"], limit, "1");
    assert.deepEqual(lines.slice(1, 4), [
      "#9 architect: found 0 of 1, 0 extra, 80 turns, $2.00, 1 without a verdict",
      "  no verdict: error_max_turns",
      "  missed: It breaks",
    ]);
    assert.match((await replay(["--run"], "{}")).lines[2]!, /no verdict: no result/);
    // What claude prints for an invalid key.
    const rejected = JSON.stringify({ subtype: "success", is_error: true, result: "Invalid API key", num_turns: 1 });
    assert.equal((await replay(["--run"], rejected, "1")).lines[2], "  no verdict: Invalid API key");
  });

  it("stops with claude's own message when it can't run", async () => {
    const { code, errors } = await replay(["--run"], "", "1");
    assert.equal(code, 1);
    assert.match(errors[0]!, /^claude failed: no credit\nCommand failed: claude /);
  });

  it("refuses a PR that no case replays, and options it doesn't know", async () => {
    assert.deepEqual((await replay(["--only", "8"], "")).errors, ["No case replays PR #8."]);
    for (const args of [["--passes", "0"], ["--only", "x"], ["--all"]]) assert.equal((await replay(args, "")).code, 1);
  });
});

it("when one review can't run, waits for the other and keeps its score, then stops", async () => {
  const lines: string[] = [];
  let folderWasThere = false;
  const reviewer: Reviewer = {
    review: async ({ role, folder }) => {
      if (role === "architect") throw new Error("claude failed");
      await setTimeout(20);
      folderWasThere = existsSync(folder);
      return { blocking: [], turns: 4, cost: 0.5 };
    },
  };
  const cases = [8, 9].map((pr) => ({ pr, title: "t", head: "h", finds: [] }));
  const replays = new ReplayReviews({ write: async () => {} }, reviewer, (line) => void lines.push(line));
  await assert.rejects(replays.run({ reviewers: ["architect", "qa-engineer"], cases }, 2), /^Error: claude failed$/);
  assert.ok(folderWasThere);
  const score = "found 0 of 0, 0 extra, 4 turns, $0.50";
  assert.deepEqual(lines, [`#8 qa-engineer: ${score}`, `Pass 1 of 2: ${score}`]);
});

it("GitSnapshots writes only the PR's own change, and fetches nothing it already has", async () => {
  const { clone, head } = await cloneWithPr();
  const snapshots = new GitSnapshots(clone);
  for (const _ of [1, 2]) {
    const folder = await mkdtemp(join(tmpdir(), "snapshot-"));
    await snapshots.write({ pr: 9, title: "t", head, finds: [] }, folder);
    const diff = await readFile(join(folder, "change.diff"), "utf8");
    assert.match(diff, /new\.txt/);
    assert.doesNotMatch(diff, /old\.txt|later\.txt/);
    git(clone, "remote", "set-url", "origin", "/nowhere");
  }
});
