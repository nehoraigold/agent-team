import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, it } from "node:test";
import { main as setStatus } from "../src/cli/set-status.ts";
import { main as syncLabels } from "../src/cli/sync-labels.ts";
import { FakeGitHub } from "./support/fake-github.ts";
import { fakeGh, fakeIo } from "./support/fakes.ts";
import { repoWithTamperedCheckout } from "./support/git-repo.ts";
import { FIXTURES } from "./support/team.ts";

const backend = { AGENT_TEAM_CONFIG: join(FIXTURES, "backend.yml") };
const labelsOf = (labels: string[]) => fakeGh((args) => (args.includes("--jq") ? labels.join("\n") : ""));

describe("set-status", () => {
  it("moves the issue as an agent by default", async () => {
    const io = fakeIo(backend, labelsOf(["pm: working"]));
    assert.equal(await setStatus(["7", "architect: to do"], io), 0);
    assert.deepEqual(io.lines, ['#7: "pm: working" → "architect: to do".']);
  });

  it("passes --reason on, for a move that requires one", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 7, labels: ["qa: working"], body: "Depends on: #3" })
      .addIssue({ number: 3 });
    const io = fakeIo(backend, github);
    assert.equal(await setStatus(["7", "qa: backlog", "--reason", "Waits on #3."], io), 0);
    assert.deepEqual([github.labelsOf(7), github.commentsOn(7)], [["qa: backlog"], ["**[QA] Waiting:** Waits on #3."]]);
  });

  it("checks the role AGENT_TEAM_ROLE names, and refuses one that isn't a CI role here", async () => {
    const refused = fakeIo({ ...backend, AGENT_TEAM_ROLE: "architect" }, labelsOf(["pm: working"]));
    assert.equal(await setStatus(["7", "developer: to do"], refused), 1);
    assert.deepEqual(refused.errors, ['#7: the architect may move only its own issues, not one in "pm: working".']);
    const unknown = fakeIo({ ...backend, AGENT_TEAM_ROLE: "designer" }, labelsOf(["pm: working"]));
    assert.equal(await setStatus(["7", "architect: to do"], unknown), 1);
    assert.deepEqual(unknown.errors, ['AGENT_TEAM_ROLE must be a role that runs in CI here, not "designer".']);
  });

  it("lets the role AGENT_TEAM_ROLE names move its own issue, by the role's handle", async () => {
    const io = fakeIo({ ...backend, AGENT_TEAM_ROLE: "qa-engineer" }, labelsOf(["qa: working"]));
    assert.equal(await setStatus(["7", "developer: to do"], io), 0);
    assert.deepEqual(io.lines, ['#7: "qa: working" → "developer: to do".']);
  });

  it("acts as the actor the environment names", async () => {
    const io = fakeIo({ ...backend, AGENT_TEAM_ACTOR: "engine" }, labelsOf(["qa: to do"]));
    assert.equal(await setStatus(["7", "qa: working"], io), 0);
  });

  it("refuses a move the actor may not make", async () => {
    const io = fakeIo(backend, labelsOf(["qa: to do"]));
    assert.equal(await setStatus(["7", "qa: working"], io), 1);
    assert.deepEqual(io.errors, ['#7: Only engine may move an issue from "qa: to do" to "qa: working", not agent.']);
  });

  it("refuses an unknown actor", async () => {
    const io = fakeIo({ ...backend, AGENT_TEAM_ACTOR: "root" }, labelsOf([]));
    assert.equal(await setStatus(["7", "pm: to do"], io), 1);
    assert.match(io.errors[0]!, /AGENT_TEAM_ACTOR must be one of engine, agent, resume, owner, platform, not "root"/);
  });

  const badArguments = [
    [],
    ["7"],
    ["abc", "pm: to do"],
    ["0", "pm: to do"],
    ["-1", "pm: to do"],
    ["1.5", "pm: to do"],
    ["7", "pm: to do", "extra"],
    ["7", "pm: to do", "--reason"],
    ["7", "pm: to do", "--why", "because"],
    ["7", "pm: to do", "--reason", "because", "extra"],
  ];
  for (const args of badArguments) {
    it(`prints usage for ${JSON.stringify(args)}`, async () => {
      const io = fakeIo(backend);
      assert.equal(await setStatus(args, io), 1);
      assert.match(io.errors[0]!, /^Usage: set-status <issue number> "<status>"/);
    });
  }

  it("reads the config from origin's default branch, not the checkout, when no file is named", async () => {
    const repo = await repoWithTamperedCheckout("version: 1\n", "version: 1\nstages: { design: true }\n");
    const io = fakeIo({}, labelsOf([]), repo);
    assert.equal(await setStatus(["7", "designer: to do"], io), 1);
    assert.deepEqual(io.errors, ['"designer: to do" isn\'t a status in this repo.']);
  });

  it("reads the default branch the environment names", async () => {
    const io = fakeIo({ DEFAULT_BRANCH: "trunk" }, labelsOf([]), await repoWithTamperedCheckout());
    assert.equal(await setStatus(["7", "pm: to do"], io), 1);
    assert.match(io.errors[0]!, /origin\/trunk/);
  });
});

describe("sync-labels", () => {
  it("reports what it created and updated, and what it left alone", async () => {
    const existing = [
      { name: "P1", color: "000000", description: "old" },
      { name: "bug", color: "d73a4a", description: "" },
    ];
    const gh = fakeGh((args) =>
      args[0] === "repos/{owner}/{repo}/labels" ? existing.map((l) => JSON.stringify(l)).join("\n") : "",
    );
    const io = fakeIo(backend, gh);
    assert.equal(await syncLabels([], io), 0);
    assert.match(io.lines[0]!, /^Created 43, updated 1, unchanged 0\.$/);
    assert.ok(io.lines.includes("+ architect: working"));
    assert.ok(io.lines.includes("~ P1"));
    assert.equal(io.lines.at(-1), "Not managed by agent-team (left alone): bug");
  });

  it("says nothing about unmanaged labels when there are none", async () => {
    const io = fakeIo(
      backend,
      fakeGh(() => ""),
    );
    assert.equal(await syncLabels([], io), 0);
    assert.ok(!io.lines.some((line) => line.startsWith("Not managed")));
  });

  it("takes no arguments", async () => {
    const io = fakeIo(backend);
    assert.equal(await syncLabels(["--all"], io), 1);
    assert.deepEqual(io.errors, ["Usage: sync-labels   (takes no arguments)"]);
  });
});
