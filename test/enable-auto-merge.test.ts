import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { main } from "../src/cli/enable-auto-merge.ts";
import type { BranchRequirements } from "../src/github/branch-rules.ts";
import { REVIEWS_CHECK } from "../src/protocol/protocol.ts";
import { FakeGitHub } from "./support/fake-github.ts";
import { fakeIo } from "./support/fakes.ts";
import { ROOT } from "./support/team.ts";

/** Runs the command on PR 9, whose base branch is "trunk" with these requirements, or with rules nobody can read. */
async function enable(requirements?: BranchRequirements, args = ["9"]) {
  const github = new FakeGitHub().addPr({ number: 9, baseRef: "trunk" });
  // The repo's default branch is protected, so a command that read it instead of the PR's own base would pass.
  github.branches.set("main", { approvals: 1, checks: [REVIEWS_CHECK] });
  if (requirements) github.branches.set("trunk", requirements);
  const io = fakeIo({}, github);
  return { code: await main(args, io), autoMerge: github.autoMerge, lines: io.lines, errors: io.errors };
}

const refusal = (missing: string) => [
  `Auto-merge stays off for PR #9: no ruleset on \`trunk\` requires ${missing}. See setup step 4 in agent-team's CONTRACT.md §11.`,
];

describe("enable-auto-merge", () => {
  it("turns on auto-merge when the base branch requires an approval and the reviews check", async () => {
    assert.deepEqual(await enable({ approvals: 1, checks: ["check", REVIEWS_CHECK] }), {
      code: 0,
      autoMerge: [9],
      lines: ["Auto-merge is on for PR #9: it merges once `trunk`'s requirements are met."],
      errors: [],
    });
  });

  const check = `the check \`${REVIEWS_CHECK}\``;
  const unprotected: [string, BranchRequirements, string][] = [
    ["an approval", { approvals: 0, checks: [REVIEWS_CHECK] }, "an approval"],
    ["the reviews check", { approvals: 1, checks: ["check"] }, check],
    ["the reviews check by its full name", { approvals: 1, checks: ["review / require-reviews"] }, check],
    ["either", { approvals: 0, checks: [] }, `an approval or ${check}`],
  ];
  for (const [what, requirements, missing] of unprotected) {
    it(`leaves auto-merge off and says why when the base branch doesn't require ${what}`, async () => {
      const result = await enable(requirements);
      assert.deepEqual(result, { code: 1, autoMerge: [], lines: [], errors: refusal(missing) });
    });
  }

  it("leaves auto-merge off when the base branch's rules can't be read", async () => {
    const result = await enable();
    assert.deepEqual([result.code, result.autoMerge], [1, []]);
    assert.match(result.errors[0]!, /can't read the rules of trunk/);
  });

  it("fails with GitHub's message when GitHub refuses, such as for a PR that nothing blocks", async () => {
    const github = new FakeGitHub().addPr({ number: 9 });
    github.branches.set("main", { approvals: 1, checks: [REVIEWS_CHECK] });
    github.pulls.enableAutoMerge = async () => {
      throw new Error("Pull request is in clean status");
    };
    const io = fakeIo({}, github);
    assert.equal(await main(["9"], io), 1);
    assert.deepEqual([io.lines, io.errors], [[], ["Pull request is in clean status"]]);
  });

  it("explains how to call it", async () => {
    for (const args of [[], ["9", "10"]]) {
      const result = await enable(undefined, args);
      assert.equal(result.code, 1);
      assert.match(result.errors[0]!, /^Usage: enable-auto-merge <PR number>/);
    }
    assert.deepEqual((await enable(undefined, ["x"])).errors, ["The PR must be a positive whole number."]);
  });
});

// Only the text makes an agent use the command: an agent can still run "gh pr merge" (#27).
describe("what agents are told about merging", async () => {
  const roles = (await readdir(join(ROOT, "roles"))).map((name) => `roles/${name}`);
  const textOf = (path: string) => readFile(join(ROOT, path), "utf8");

  it("never names gh pr merge, which can merge a PR at once", async () => {
    for (const path of ["WORKFLOW.md", ...roles]) assert.doesNotMatch(await textOf(path), /gh pr merge/, path);
  });

  it("names enable-auto-merge wherever a role opens a PR", async () => {
    for (const path of ["WORKFLOW.md", "roles/developer.md", "roles/product-manager.md"])
      assert.match(await textOf(path), /\.agent-team\/bin\/enable-auto-merge <PR>/, path);
  });
});
