import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { LoadInstructions } from "../../src/engine/instructions.ts";
import { ROOT } from "../../src/root.ts";
import { CONFIGS, teamFor } from "../support/team.ts";

const files = (entries: Record<string, string>) => ({ read: async (path: string) => entries[path] });

describe("LoadInstructions", async () => {
  const team = await teamFor("backend");

  it("writes the base role and WORKFLOW.md from agent-team, and the add-on and CLAUDE.md from the repo", async () => {
    const folder = join(await mkdtemp(join(tmpdir(), "trusted-")), "trusted");
    const repo = files({ ".github/agent-team/roles/architect.md": "# add-on", "CLAUDE.md": "# repo rules" });
    const written = await new LoadInstructions(ROOT, repo, team).run(team.role("architect"), folder);
    assert.deepEqual(written, ["role.md", "role-addon.md", "WORKFLOW.md", "team.yml", "CLAUDE.md"]);
    assert.equal(
      await readFile(join(folder, "role.md"), "utf8"),
      await readFile(join(ROOT, "roles", "architect.md"), "utf8"),
    );
    assert.equal(await readFile(join(folder, "role-addon.md"), "utf8"), "# add-on");
  });

  it("skips the repo files it doesn't have", async () => {
    const folder = await mkdtemp(join(tmpdir(), "trusted-"));
    assert.deepEqual(await new LoadInstructions(ROOT, files({}), team).run(team.role("qa-engineer"), folder), [
      "role.md",
      "WORKFLOW.md",
      "team.yml",
    ]);
    assert.deepEqual((await readdir(folder)).sort(), ["WORKFLOW.md", "role.md", "team.yml"]);
  });

  it("fails for a role with no base role file", async () => {
    await assert.rejects(
      new LoadInstructions(ROOT, files({}), team).run(team.role("platform-engineer"), tmpdir()),
      /ENOENT/,
    );
  });
});

describe("base roles", async () => {
  const catalog = (await teamFor("app")).catalog;

  it("exist for every role that runs in CI, and tell agents to change status only through set-status or the rules", async () => {
    const workflow = await readFile(join(ROOT, "WORKFLOW.md"), "utf8");
    assert.match(workflow, /\.agent-team\/bin\/set-status/);
    for (const role of catalog.roles.filter((candidate) => !candidate.local)) {
      const text = await readFile(join(ROOT, "roles", `${role.id}.md`), "utf8");
      assert.ok(text.length > 0, role.id);
    }
  });

  it("name only statuses and labels the protocol has", async () => {
    const known = /`((?:pm|designer|architect|qa|developer|platform|review|gate|type|area): [^`]+)`/g;
    const { desiredLabels } = await import("../../src/labels/desired-labels.ts");
    // No single config has every label: each gate's labels exist only where its stage is gated.
    const teams = await Promise.all(CONFIGS.map(teamFor));
    const labels = new Set(teams.flatMap((team) => desiredLabels(team).map((label) => label.name)));
    const texts = await Promise.all(
      [...catalog.roles.filter((role) => !role.local).map((role) => `roles/${role.id}.md`), "WORKFLOW.md"].map((path) =>
        readFile(join(ROOT, path), "utf8"),
      ),
    );
    const named = texts.flatMap((text) => [...text.matchAll(known)].map((match) => match[1]!));
    const placeholders = /<|…/;
    assert.deepEqual(
      named.filter((name) => !placeholders.test(name) && !labels.has(name)),
      [],
    );
  });
});
