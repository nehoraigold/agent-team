import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  DefaultBranchConfigSource,
  DefaultBranchFiles,
  FileConfigSource,
  MissingConfigError,
} from "../src/config/config-sources.ts";
import { repoBeingSetUp, repoWithTamperedCheckout } from "./support/git-repo.ts";

describe("DefaultBranchConfigSource", () => {
  it("reads origin's default branch, not the checkout", async () => {
    const clone = await repoWithTamperedCheckout();
    assert.equal(await new DefaultBranchConfigSource("main", clone).read(), "version: 1 # from main\n");
  });

  it("tells a branch with no config from a branch that isn't there", async () => {
    const clone = await repoWithTamperedCheckout();
    const missingBranch = new DefaultBranchConfigSource("missing", clone).read();
    await assert.rejects(missingBranch, (error) => !(error instanceof MissingConfigError));
    const missingFile = new DefaultBranchConfigSource("main", await repoBeingSetUp()).read();
    await assert.rejects(
      missingFile,
      (error) =>
        error instanceof MissingConfigError && error.message === "origin/main has no .github/agent-team/config.yml.",
    );
  });
});

describe("DefaultBranchFiles", () => {
  it("reads a file from origin's default branch, or nothing if it isn't there", async () => {
    const clone = await repoWithTamperedCheckout();
    const files = new DefaultBranchFiles("main", clone);
    assert.equal(await files.read(".github/agent-team/config.yml"), "version: 1 # from main\n");
    assert.equal(await files.read("CLAUDE.md"), undefined);
  });
});

describe("FileConfigSource", () => {
  it("reads the file", async () => {
    const folder = await mkdtemp(join(tmpdir(), "config-"));
    await writeFile(join(folder, "config.yml"), "version: 1\n");
    assert.equal(await new FileConfigSource(join(folder, "config.yml")).read(), "version: 1\n");
  });
});
