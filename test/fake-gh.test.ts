import assert from "node:assert/strict";
import { open, readFile } from "node:fs/promises";
import { it } from "node:test";
import { ghApi } from "../src/github/gh-cli.ts";
import { fakeGhEnvironment } from "./support/fake-gh.ts";

it("the fake gh replaces its state file whole, so a call at the same time never reads half of it (#136)", async () => {
  const { env, state } = await fakeGhEnvironment({ issues: { 7: ["P1"] } });
  const before = await readFile(env.FAKE_GH_STATE!, "utf8");
  // Another call, which has opened the file and hasn't read it yet.
  const reader = await open(env.FAKE_GH_STATE!);
  try {
    await ghApi(env)(["repos/{owner}/{repo}/issues/7/labels"]);
    assert.equal(await reader.readFile("utf8"), before);
  } finally {
    await reader.close();
  }
  assert.equal((await state()).calls.length, 1);
});
