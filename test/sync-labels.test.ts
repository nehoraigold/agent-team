import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SyncLabels } from "../src/commands/sync-labels.ts";
import { FakeRepoLabels } from "./support/fakes.ts";

const label = (name: string, color = "aaaaaa", description = "d") => ({ name, color, description });

describe("SyncLabels", () => {
  it("creates missing labels, fixes changed ones and leaves the rest alone", async () => {
    const repo = new FakeRepoLabels([
      label("same"),
      label("same color, other case", "AAAAAA"),
      label("old color", "bbbbbb"),
      label("old description", "aaaaaa", "before"),
      label("Renamed Case"),
      label("bug"),
    ]);
    const report = await new SyncLabels(repo).run([
      label("same"),
      label("same color, other case"),
      label("old color"),
      label("old description"),
      label("renamed case"),
      label("new"),
    ]);
    assert.deepEqual(report, {
      created: ["new"],
      updated: ["old color", "old description", "renamed case"],
      unchanged: ["same", "same color, other case"],
      unmanaged: ["bug"],
    });
    assert.deepEqual(repo.calls, [
      "update old color -> old color",
      "update old description -> old description",
      "update Renamed Case -> renamed case",
      "create new",
    ]);
  });

  it("renames a label to its new name, so every issue that had it keeps it", async () => {
    const repo = new FakeRepoLabels([label("On Hold", "e4e4e7")]);
    const report = await new SyncLabels(repo).run([{ ...label("owner: to do", "e4e4e7"), formerly: "on hold" }]);
    assert.deepEqual(report, {
      created: [],
      updated: ["owner: to do (renamed from On Hold)"],
      unchanged: [],
      unmanaged: [],
    });
    assert.deepEqual(repo.calls, ["update On Hold -> owner: to do"]);
  });

  it("creates the new label when the old one is gone, and leaves the old one alone when both exist", async () => {
    const renamed = { ...label("owner: to do"), formerly: "on hold" };
    const missing = new FakeRepoLabels([]);
    assert.deepEqual((await new SyncLabels(missing).run([renamed])).created, ["owner: to do"]);
    const both = new FakeRepoLabels([label("owner: to do"), label("on hold")]);
    const report = await new SyncLabels(both).run([renamed]);
    assert.deepEqual([report.unchanged, report.unmanaged], [["owner: to do"], ["on hold"]]);
  });
});
