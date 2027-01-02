import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { StatusSweep } from "../../src/engine/status-sweep.ts";
import { FakeGitHub } from "../support/fake-github.ts";
import { BOT, OWNER, engineFor } from "../support/engine.ts";

describe("StatusSweep", () => {
  it("gives a new issue pm: to do, an issue with an open PR in review, and leaves the rest", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 1, labels: ["type: bug"] })
      .addIssue({ number: 2, author: BOT })
      .addIssue({ number: 3, labels: ["qa: to do"] })
      .addIssue({ number: 4 })
      .addPr({ number: 9, closes: [4] });
    const { context } = await engineFor("backend", github);
    assert.equal(await new StatusSweep(context).run(), 3);
    assert.deepEqual(
      [1, 2, 3, 4].map((n) => github.labelsOf(n)),
      [["type: bug", "pm: to do"], ["pm: to do"], ["qa: to do"], ["in review"]],
    );
  });

  it("triages an issue left in the old pm: backlog, whose label stays until the owner deletes it (#101)", async () => {
    const github = new FakeGitHub().addIssue({ number: 1, labels: ["pm: backlog"] });
    const { context } = await engineFor("backend", github);
    assert.equal(await new StatusSweep(context).run(), 1);
    assert.deepEqual(github.labelsOf(1), ["pm: backlog", "pm: to do"]);
  });

  it("leaves an outsider's issue alone when the intake takes only the owner's", async () => {
    const github = new FakeGitHub().addIssue({ number: 1, author: "stranger" });
    const { context, io } = await engineFor("backend", github);
    assert.equal(await new StatusSweep(context).run(), 0);
    assert.match(io.lines[0]!, /#1 has no status and is from stranger/);
  });

  it("triages an outsider's issue when the intake takes anyone's", async () => {
    const github = new FakeGitHub().addIssue({ number: 1, author: "stranger" });
    const { context } = await engineFor("app", github);
    await new StatusSweep(context).run();
    assert.deepEqual(github.labelsOf(1), ["pm: to do"]);
  });

  it("reports an issue with two statuses and changes nothing", async () => {
    const github = new FakeGitHub().addIssue({ number: 1, labels: ["qa: to do", "on hold"] });
    const { context, io } = await engineFor("backend", github);
    assert.equal(await new StatusSweep(context).run(), 0);
    assert.deepEqual(io.lines, ["::warning::#1 has 2 statuses (qa: to do, on hold). Leave it one."]);
  });

  it("looks at only the issue it's given", async () => {
    const github = new FakeGitHub().addIssue({ number: 1 }).addIssue({ number: 2 });
    const { context } = await engineFor("backend", github);
    assert.equal(await new StatusSweep(context).run(2), 1);
    assert.deepEqual(github.labelsOf(1), []);
  });

  it("moves an issue that waits for work to in review once the team has a PR that does it (#109)", async () => {
    const after = async (
      label: string,
      pr: { author?: string; closes?: number[]; headRef?: string; labels?: string[] },
    ) => {
      const github = new FakeGitHub()
        .addIssue({ number: 1, labels: [label, "P2"] })
        .addPr({ number: 9, author: OWNER, closes: [1], ...pr });
      const { context } = await engineFor("backend", github);
      await new StatusSweep(context).run();
      return github.labelsOf(1)[0] === label ? label : github.labelsOf(1).at(-1);
    };
    for (const label of ["pm: to do", "architect: to do", "architect: backlog", "qa: backlog"])
      assert.equal(await after(label, {}), "in review", label);
    assert.equal(await after("architect: backlog", { author: BOT, closes: [], headRef: "claude/1-x" }), "in review");
    for (const label of ["architect: working", "qa: asking owner", "on hold", "developer: to do", "platform: to do"])
      assert.equal(await after(label, {}), label);
    assert.equal(await after("architect: backlog", { author: "stranger" }), "architect: backlog");
    const platform = ["area: platform"];
    for (const label of ["developer: to do", "developer: backlog"])
      assert.equal(await after(label, { labels: platform }), "in review", label);
    assert.equal(await after("platform: to do", { labels: platform }), "platform: to do");
    assert.equal(await after("developer: to do", { labels: platform, author: "stranger" }), "developer: to do");
  });
});
