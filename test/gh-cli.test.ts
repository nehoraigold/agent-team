import assert from "node:assert/strict";
import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, it } from "node:test";
import { ghApi } from "../src/github/gh-cli.ts";
import { fakeGhEnvironment } from "./support/fake-gh.ts";

describe("ghApi", () => {
  it('runs "gh api" with the arguments and returns its output', async () => {
    const { env } = await fakeGhEnvironment({ issues: { 7: ["P1", "qa: to do"] } });
    assert.equal(await ghApi(env)(["repos/{owner}/{repo}/issues/7/labels"]), "P1\nqa: to do\n");
  });

  it("sends the input on stdin", async () => {
    const { env, state } = await fakeGhEnvironment();
    await ghApi(env)(["--method", "PUT", "repos/{owner}/{repo}/issues/7/labels", "--input", "-"], '{"labels":["x"]}');
    assert.deepEqual((await state()).issues["7"], ["x"]);
  });

  it("returns more than Node's default 1 MB, as a page of workflow runs needs", async () => {
    const folder = await mkdtemp(join(tmpdir(), "long-gh-"));
    await writeFile(join(folder, "gh"), "#!/bin/sh\nhead -c 3000000 /dev/zero | tr '\\0' x\n");
    await chmod(join(folder, "gh"), 0o755);
    const env = { ...process.env, PATH: `${folder}${delimiter}${process.env.PATH}` };
    assert.equal((await ghApi(env)(["x"])).length, 3_000_000);
  });

  it("fails with gh's own message", async () => {
    const { env } = await fakeGhEnvironment();
    await assert.rejects(
      ghApi({ ...env, FAKE_GH_FAIL: "1" })(["repos/{owner}/{repo}/labels"]),
      new Error("gh api repos/{owner}/{repo}/labels failed: HTTP 502: Bad Gateway"),
    );
  });

  it("returns output larger than Node's default 1 MiB buffer, as a busy repo's runs can be", async () => {
    const folder = await mkdtemp(join(tmpdir(), "loud-gh-"));
    await writeFile(join(folder, "gh"), `#!/bin/sh\nhead -c ${3 * 1024 * 1024} /dev/zero | tr '\\0' 'x'\n`);
    await chmod(join(folder, "gh"), 0o755);
    const env = { ...process.env, PATH: `${folder}${delimiter}${process.env.PATH}` };
    assert.equal((await ghApi(env)(["x"])).length, 3 * 1024 * 1024);
  });

  it("fails with the exit status when gh says nothing", async () => {
    const folder = await mkdtemp(join(tmpdir(), "silent-gh-"));
    await writeFile(join(folder, "gh"), "#!/bin/sh\nexit 3\n");
    await chmod(join(folder, "gh"), 0o755);
    const env = { ...process.env, PATH: `${folder}${delimiter}${process.env.PATH}` };
    await assert.rejects(ghApi(env)(["x"]), /gh api x failed: Command failed: gh api x/);
  });
});
