import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { StatusVocabulary } from "../src/status/status-vocabulary.ts";
import { teamFor } from "./support/team.ts";

describe("StatusVocabulary", async () => {
  const app = new StatusVocabulary(await teamFor("app"));
  const backend = new StatusVocabulary(await teamFor("backend"));

  it("has five states for each stage role, but no backlog for triage, then the two without a role", () => {
    assert.equal(app.all().length, 6 * 5 - 1 + 2);
    assert.equal(backend.all().length, 5 * 5 - 1 + 2);
    assert.deepEqual(
      backend
        .all()
        .slice(-2)
        .map((status) => backend.format(status)),
      ["on hold", "in review"],
    );
  });

  it("knows only its own roles", () => {
    assert.ok(app.isStatusLabel("designer: working"));
    assert.ok(!backend.isStatusLabel("designer: working"));
  });

  it("has no backlog for triage, which ignores dependencies (#101)", () => {
    assert.equal(app.parse("pm: backlog"), undefined);
    assert.ok(app.isStatusLabel("qa: backlog"));
  });

  it("doesn't mistake review labels for statuses", () => assert.equal(app.parse("review: asking owner"), undefined));

  it("finds the statuses among an issue's labels", () => {
    const labels = ["type: bug", "P1", "architect: to do", "review: asking owner", "in review"];
    assert.deepEqual(
      app.find(labels).map((status) => app.format(status)),
      ["architect: to do", "in review"],
    );
  });
});
