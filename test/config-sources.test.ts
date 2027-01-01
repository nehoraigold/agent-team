import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { DefaultBranchConfigSource, FileConfigSource } from "../src/config/config-sources.ts";
import { repoWithTamperedCheckout } from "./support/git-repo.ts";

describe("DefaultBranchConfigSource", () => {
  it("reads origin's default branch, not the checkout", async () => {
    const clone = await repoWithTamperedCheckout();
    assert.equal(await new DefaultBranchConfigSource("main", clone).read(), "version: 1 # from main\n");
  });

  it("fails when the branch has no config", async () => {
    const clone = await repoWithTamperedCheckout();
    await assert.rejects(new DefaultBranchConfigSource("missing", clone).read());
  });
});

describe("FileConfigSource", () => {
  it("reads the file", async () => {
    const folder = await mkdtemp(join(tmpdir(), "config-"));
    await writeFile(join(folder, "config.yml"), "version: 1\n");
    assert.equal(await new FileConfigSource(join(folder, "config.yml")).read(), "version: 1\n");
  });
});
