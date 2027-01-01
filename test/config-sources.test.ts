import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { DefaultBranchConfigSource, DefaultBranchFiles, FileConfigSource } from "../src/config/config-sources.ts";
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

describe("DefaultBranchFiles", () => {
  it("reads a file from origin's default branch, or nothing if it isn't there", async () => {
    const clone = await repoWithTamperedCheckout();
    const files = new DefaultBranchFiles("main", clone);
    assert.equal(await files.read(".github/agent-team/config.yml"), "version: 1 # from main\n");
    assert.equal(await files.read("CLAUDE.md"), undefined);
  });

  it("names the branch when the config is missing there", async () => {
    const clone = await repoWithTamperedCheckout();
    const { execFileSync } = await import("node:child_process");
    execFileSync("git", [
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@t",
      "-C",
      clone,
      "rm",
      "-qf",
      ".github/agent-team/config.yml",
    ]);
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-C", clone, "commit", "-qm", "rm"]);
    execFileSync("git", ["-C", clone, "update-ref", "refs/remotes/origin/bare", "HEAD"]);
    await assert.rejects(
      new DefaultBranchConfigSource("bare", clone).read(),
      /origin\/bare has no \.github\/agent-team\/config\.yml\./,
    );
  });
});

describe("FileConfigSource", () => {
  it("reads the file", async () => {
    const folder = await mkdtemp(join(tmpdir(), "config-"));
    await writeFile(join(folder, "config.yml"), "version: 1\n");
    assert.equal(await new FileConfigSource(join(folder, "config.yml")).read(), "version: 1\n");
  });
});
