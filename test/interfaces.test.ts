import assert from "node:assert/strict";
import { describe, it } from "node:test";

// These files hold only interfaces and types: the contracts other modules depend on.
// They must stay free of runtime code, so implementations live elsewhere and these never need tests of their own.
const INTERFACE_FILES = [
  "catalog/catalog.ts",
  "config/repo-files.ts",
  "config/team-config.ts",
  "engine/context.ts",
  "engine/event.ts",
  "github/actions.ts",
  "github/branch-rules.ts",
  "github/github.ts",
  "github/issues.ts",
  "github/pull-requests.ts",
  "github/releases.ts",
  "inbox/inbox.ts",
  "labels/label.ts",
  "replay/replay.ts",
];

describe("interface files", () => {
  for (const file of INTERFACE_FILES) {
    it(`${file} has no runtime exports`, async () => {
      assert.deepEqual(Object.keys(await import(`../src/${file}`)), []);
    });
  }
});
