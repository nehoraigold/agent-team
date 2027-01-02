import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GhIssueLabels } from "../src/github/gh-issue-labels.ts";
import { GhRepoLabels } from "../src/github/gh-repo-labels.ts";
import { fakeGh } from "./support/fakes.ts";

describe("GhIssueLabels", () => {
  it("lists an issue's label names across pages", async () => {
    const gh = fakeGh(() => "P1\narchitect: to do\n");
    assert.deepEqual(await new GhIssueLabels(gh).list(7), ["P1", "architect: to do"]);
    assert.deepEqual(gh.calls, [{ args: ["repos/{owner}/{repo}/issues/7/labels", "--paginate", "--jq", ".[].name"] }]);
  });

  it("lists no labels for an issue with none", async () => {
    assert.deepEqual(await new GhIssueLabels(fakeGh(() => "")).list(7), []);
  });

  it("replaces the labels with one PUT, passing names as JSON so quotes and spaces survive", async () => {
    const gh = fakeGh();
    await new GhIssueLabels(gh).replace(7, ['say "hi"', "architect: to do"]);
    assert.deepEqual(gh.calls, [
      {
        args: ["--method", "PUT", "repos/{owner}/{repo}/issues/7/labels", "--input", "-"],
        input: '{"labels":["say \\"hi\\"","architect: to do"]}',
      },
    ]);
  });
});

describe("GhRepoLabels", () => {
  it("lists labels, reading a missing description as empty", async () => {
    const gh = fakeGh(
      () => '{"name":"P1","color":"ef4444","description":"Next up"}\n{"name":"x","color":"000000","description":""}\n',
    );
    assert.deepEqual(await new GhRepoLabels(gh).list(), [
      { name: "P1", color: "ef4444", description: "Next up" },
      { name: "x", color: "000000", description: "" },
    ]);
    assert.match(gh.calls[0]!.args.at(-1)!, /\.description \/\/ ""/);
  });

  it("creates a label with a POST, sending only what GitHub stores", async () => {
    const gh = fakeGh();
    await new GhRepoLabels(gh).create({ name: "qa: to do", color: "93c5fd", description: "d", formerly: "x" });
    assert.deepEqual(gh.calls, [
      {
        args: ["--method", "POST", "repos/{owner}/{repo}/labels", "--input", "-"],
        input: '{"name":"qa: to do","color":"93c5fd","description":"d"}',
      },
    ]);
  });

  it("updates a label by its current name, URL-encoded, and can fix its case", async () => {
    const gh = fakeGh();
    await new GhRepoLabels(gh).update("QA: To Do", { name: "qa: to do", color: "93c5fd", description: "d" });
    assert.deepEqual(gh.calls, [
      {
        args: ["--method", "PATCH", "repos/{owner}/{repo}/labels/QA%3A%20To%20Do", "--input", "-"],
        input: '{"new_name":"qa: to do","color":"93c5fd","description":"d"}',
      },
    ]);
  });
});
