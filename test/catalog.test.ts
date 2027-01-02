import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadCatalog } from "../src/catalog/load-catalog.ts";
import { parsePattern } from "../src/status/status-pattern.ts";
import { STATES } from "../src/status/status.ts";
import { realCatalog } from "./support/team.ts";

describe("the real catalog", async () => {
  const catalog = await realCatalog();
  const stageIds = catalog.stages.map((stage) => stage.id);
  const roleIds = catalog.roles.map((role) => role.id);

  it("lists each kind of comment once, posted only by roles that exist, any role, or the automation", () => {
    const kinds = catalog.comments.map((comment) => comment.kind);
    assert.equal(new Set(kinds).size, kinds.length);
    const posters = new Set([...catalog.roles.map((role) => role.id), "any", "automation"]);
    for (const { kind, by, when } of catalog.comments) {
      assert.ok(by.length > 0 && by.every((poster) => posters.has(poster)), kind);
      assert.match(kind, /^[A-Z][A-Za-z]*( [a-z]+)*$/, kind);
      assert.ok(when.length > 0, kind);
    }
  });

  it("gives every role a unique comment header", () => {
    const headers = catalog.roles.map((role) => role.header);
    assert.ok(
      headers.every((header) => /^[A-Z][A-Za-z ]+$/.test(header)),
      headers.join(", "),
    );
    assert.equal(new Set(headers).size, headers.length);
  });

  it("gives every role a unique handle", () => {
    const handles = catalog.roles.map((role) => role.handle);
    assert.equal(new Set(handles).size, handles.length);
  });

  it("uses each role for at most one stage, so a status names one stage", () => {
    const owners = catalog.stages.map((stage) => stage.roleId);
    assert.equal(new Set(owners).size, owners.length);
  });

  it("has unique stage ids", () => assert.equal(new Set(stageIds).size, stageIds.length));

  it("gives every stage a role that exists", () => {
    for (const stage of catalog.stages) assert.ok(roleIds.includes(stage.roleId), stage.id);
  });

  it("hands off only to stages that exist and come later", () => {
    for (const [index, stage] of catalog.stages.entries()) {
      for (const next of stage.next) assert.ok(stageIds.indexOf(next) > index, `${stage.id} → ${next}`);
    }
  });

  it("has only valid transition patterns and actors", () => {
    const actors = ["engine", "agent", "resume", "owner", "platform", "any"];
    for (const rule of catalog.transitions) {
      parsePattern(rule.from);
      parsePattern(rule.to);
      assert.ok(rule.by.length > 0 && rule.by.every((actor) => actors.includes(actor)), JSON.stringify(rule));
    }
  });

  it("gives every role that runs in CI a model, turn limit, timeout and setup choice", () => {
    for (const role of catalog.roles.filter((candidate) => !candidate.local)) {
      assert.ok(role.model && role.maxTurns > 0 && role.timeout > 0, role.id);
    }
  });

  it("gives every stage that can be gated a next stage, where a sign-off sends the issue", () => {
    for (const stage of catalog.stages.filter((candidate) => candidate.gate !== undefined)) {
      assert.ok(stage.next.length > 0, stage.id);
    }
  });

  it("gives every stage a task for its agent", () => {
    for (const stage of catalog.stages) assert.ok(stage.task, stage.id);
  });

  it("has exactly one builder, which holds the stage the developer WIP limit counts", () => {
    const builders = catalog.roles.filter((role) => role.builds);
    assert.equal(builders.length, 1);
    assert.equal(catalog.stages.find((stage) => stage.wip === "developer")?.roleId, builders[0]!.id);
  });

  it("keeps every agent's timeout under an hour, when the action's GitHub token expires", () => {
    for (const role of catalog.roles.filter((candidate) => !candidate.local)) assert.ok(role.timeout <= 55, role.id);
    assert.ok(catalog.limits.oneOff.timeout <= 55, "one_off");
  });

  it("styles every state", () => {
    assert.deepEqual(Object.keys(catalog.labels.statuses).sort(), [...STATES].sort());
  });
});

describe("loadCatalog", () => {
  it("fills in defaults for optional fields", async () => {
    const folder = await mkdtemp(join(tmpdir(), "catalog-"));
    const files: Record<string, string> = {
      "roles.yml": "solo: { handle: solo, title: soloist }\n",
      "stages.yml": "- { id: only, role: solo, doing: doing it }\n",
      "transitions.yml": "[]\n",
      "labels.yml": "statuses: {}\nfixed_statuses: {}\n",
      "limits.yml": "one_off: { max_turns: 9, timeout: 8 }\n",
      "trust.yml": "bot: b[bot]\nengine: e[bot]\ndelegates: []\n",
      "tools.yml": "[Read]\n",
      "comments.yml": "[]\n",
    };
    await Promise.all(Object.entries(files).map(([name, text]) => writeFile(join(folder, name), text)));
    const catalog = await loadCatalog(folder);
    assert.deepEqual(catalog.roles, [
      {
        id: "solo",
        handle: "solo",
        header: undefined,
        title: "soloist",
        reviews: undefined,
        unskippable: false,
        builds: false,
        routine: undefined,
        local: false,
        model: undefined,
        maxTurns: undefined,
        timeout: undefined,
        setup: false,
      },
    ]);
    assert.deepEqual(catalog.stages, [
      {
        id: "only",
        roleId: "solo",
        doing: "doing it",
        task: undefined,
        next: [],
        optional: false,
        gate: undefined,
        wip: undefined,
        arrows: {},
        ignoresDependencies: false,
      },
    ]);
    assert.deepEqual(catalog.labels, { statuses: {}, fixedStatuses: {} });
    assert.deepEqual(catalog.limits.oneOff, { maxTurns: 9, timeout: 8 });
    assert.deepEqual(catalog.tools, ["Read"]);
  });
});
