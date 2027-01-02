import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { GitHub } from "../../src/github/github.ts";
import { BOT } from "../support/engine.ts";
import { FakeGitHub } from "../support/fake-github.ts";
import { addReadyPr, mainRun, prRun, runInbox } from "../support/owner-inbox.ts";
import { ROOT } from "../support/team.ts";

/** One item of every kind, added in an order unlike the one they print in. */
function everyKind(): FakeGitHub {
  const github = new FakeGitHub()
    .addIssue({ number: 1, labels: ["on hold"] })
    .addIssue({ number: 2, labels: ["bug", "qa: to do"] })
    .addIssue({ number: 3, labels: ["platform: to do"] })
    .addIssue({ number: 4, labels: ["qa: asking owner"] })
    .addPr({ number: 8, labels: ["review: asking owner"] });
  for (const number of [4, 8])
    github.record(number, { kind: "commented", actor: BOT, body: "**[QA] Needs human:** ?" });
  github.workflowRuns.push(mainRun(50));
  return addReadyPr(github);
}

describe("owner-inbox: the list", () => {
  it("AC-18: prints the sections in their order", async () => {
    const { items } = await runInbox(everyKind());
    assert.deepEqual(
      items.map((line) => line.split(/: | \(/)[0]),
      [
        "- Answer #4",
        "- Approve #9",
        "- Answer #8",
        "- Do the platform work on #3",
        "- Fix main",
        "- Fix the labels on #2",
        "- #1 is on hold",
      ],
    );
  });

  it("AC-19: says so when nothing waits, and lists holds after that", async () => {
    const github = new FakeGitHub();
    github.workflowRuns.push(mainRun(1, { conclusion: "success" }));
    assert.deepEqual(await runInbox(github), { code: 0, lines: ["Nothing waits on you."], errors: [], items: [] });
    github.addIssue({ number: 1, labels: ["on hold"] });
    const { lines } = await runInbox(github);
    assert.deepEqual([lines.length, lines[0]], [2, "Nothing waits on you."]);
    assert.match(lines[1]!, /^- #1 is on hold: /);
  });

  it("AC-19: doesn't say so when anything else waits", async () => {
    assert.ok(!(await runInbox(everyKind())).lines.includes("Nothing waits on you."));
  });

  it("AC-23: changes nothing on GitHub", async () => {
    const github = everyKind();
    const state = () => structuredClone([github.labels, github.history, github.dispatched, github.reruns]);
    const before = state();
    await runInbox(github);
    assert.deepEqual(state(), before);
  });
});

describe("owner-inbox: failures", () => {
  const fail = async (): Promise<never> => {
    throw new Error("HTTP 502");
  };
  const broken: [string, (github: FakeGitHub) => GitHub][] = [
    ["issues.listOpen", (github) => ({ ...github, issues: { ...github.issues, listOpen: fail } })],
    ["timeline.events", (github) => ({ ...github, timeline: { events: fail } })],
    ["pulls.listOpen", (github) => ({ ...github, pulls: { ...github.pulls, listOpen: fail } })],
    ["pulls.files", (github) => ({ ...github, pulls: { ...github.pulls, files: fail } })],
    ["actions.runs", (github) => ({ ...github, actions: { ...github.actions, runs: fail } })],
    ["actions.lastCommitAt", (github) => ({ ...github, actions: { ...github.actions, lastCommitAt: fail } })],
  ];
  for (const [read, breakIt] of broken) {
    it(`AC-20: prints only the error when ${read} fails`, async () => {
      const { code, lines, errors } = await runInbox(breakIt(everyKind()));
      assert.deepEqual([code, lines, errors], [1, [], ["HTTP 502"]]);
    });
  }

  for (const args of [[], [""], ["owner", "extra"]]) {
    it(`AC-21: prints usage for ${JSON.stringify(args)}`, async () => {
      const { code, lines, errors } = await runInbox(everyKind(), { args });
      assert.deepEqual([code, lines], [1, []]);
      assert.match(errors[0]!, /^Usage: owner-inbox /);
    });
  }

  it("AC-21: fails when the config names no CI workflow", async () => {
    const { code, lines, errors } = await runInbox(everyKind(), { config: "minimal" });
    assert.deepEqual([code, lines], [1, []]);
    assert.match(errors[0]!, /config\.yml sets no ci\.workflow/);
  });
});

describe("owner-inbox: nothing hardcoded", () => {
  it("AC-22: reads the CI workflow that the config names", async () => {
    const config = join(await mkdtemp(join(tmpdir(), "config-")), "config.yml");
    await writeFile(config, "version: 1\nci:\n  workflow: test.yml\n");
    const github = everyKind();
    const ciItems = async () =>
      (await runInbox(github, { config })).items.filter((line) => /^- (Approve|Fix main)/.test(line)).length;
    assert.equal(await ciItems(), 0);
    github.workflowRuns.push(mainRun(60, { workflow: "test.yml" }), prRun(61, { workflow: "test.yml" }));
    assert.equal(await ciItems(), 2);
  });

  it("AC-22: src/inbox/ names no CI file, role status or review label", async () => {
    const folder = join(ROOT, "src", "inbox");
    for (const file of await readdir(folder)) {
      const text = await readFile(join(folder, file), "utf8");
      assert.doesNotMatch(text, /ci\.yml|review: |[a-z]: (backlog|to do|working|asking owner|blocked)/, file);
    }
  });
});
