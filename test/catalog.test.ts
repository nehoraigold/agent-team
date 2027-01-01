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
    };
    await Promise.all(Object.entries(files).map(([name, text]) => writeFile(join(folder, name), text)));
    const catalog = await loadCatalog(folder);
    assert.deepEqual(catalog.roles, [
      { id: "solo", handle: "solo", title: "soloist", reviews: false, routine: undefined },
    ]);
    assert.deepEqual(catalog.stages, [
      { id: "only", roleId: "solo", doing: "doing it", next: [], optional: false, gate: undefined },
    ]);
    assert.deepEqual(catalog.labels, { statuses: {}, fixedStatuses: {} });
  });
});
