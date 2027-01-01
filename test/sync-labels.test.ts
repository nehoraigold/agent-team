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
});
