import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { exitCodeOf, processIo, writeOutput } from "../src/cli/io.ts";
import { positiveInt } from "../src/cli/environment.ts";
import { runUrl } from "../src/cli/context.ts";
import { fakeIo } from "./support/fakes.ts";

describe("writeOutput", () => {
  it("appends to $GITHUB_OUTPUT", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "out-")), "output");
    writeOutput(file, "a", "1");
    writeOutput(file, "b", '{"x":2}');
    assert.equal(await readFile(file, "utf8"), 'a=1\nb={"x":2}\n');
  });

  it("prints it outside Actions", (t) => {
    const log = t.mock.method(console, "log", () => {});
    writeOutput(undefined, "a", "1");
    assert.deepEqual(log.mock.calls[0]!.arguments, ["a=1"]);
  });

  it("refuses a value that would break the output file", () =>
    assert.throws(() => writeOutput(undefined, "a", "1\nb=2"), /The output a must be one line/));
});

describe("processIo", () => {
  it("adds summaries to $GITHUB_STEP_SUMMARY", async (t) => {
    const file = join(await mkdtemp(join(tmpdir(), "out-")), "summary");
    const before = process.env.GITHUB_STEP_SUMMARY;
    process.env.GITHUB_STEP_SUMMARY = file;
    t.after(() => {
      if (before === undefined) delete process.env.GITHUB_STEP_SUMMARY;
      else process.env.GITHUB_STEP_SUMMARY = before;
    });
    processIo().summary("# One");
    processIo().summary("two");
    assert.equal(await readFile(file, "utf8"), "# One\ntwo\n");
  });

  it("talks to the real process", async (t) => {
    const log = t.mock.method(console, "log", () => {});
    const error = t.mock.method(console, "error", () => {});
    const io = processIo();
    io.out("o");
    io.err("e");
    io.output("k", "v");
    io.summary("s");
    await io.wait(1);
    assert.ok(io.now() instanceof Date);
    assert.equal(io.cwd, process.cwd());
    assert.deepEqual([log.mock.calls.length >= 1, error.mock.calls[0]!.arguments], [true, ["e"]]);
  });
});

describe("exitCodeOf", () => {
  it("passes a command's own exit code through", async () =>
    assert.equal(await exitCodeOf(fakeIo({}), async () => 3), 3));
});

describe("positiveInt and runUrl", () => {
  it("accepts only positive whole numbers", () => {
    assert.equal(positiveInt("12", "N"), 12);
    for (const bad of [undefined, "", "0", "-3", "1.5", "x"])
      assert.throws(() => positiveInt(bad, "N"), /N must be a positive whole number/);
  });

  it("links the run", () =>
    assert.equal(
      runUrl({ GITHUB_SERVER_URL: "https://github.com", GITHUB_REPOSITORY: "o/r", GITHUB_RUN_ID: "5" }),
      "https://github.com/o/r/actions/runs/5",
    ));
});
