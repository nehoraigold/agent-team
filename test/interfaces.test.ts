import assert from "node:assert/strict";
import { describe, it } from "node:test";

// These files hold only interfaces and types: the contracts other modules depend on.
// They must stay free of runtime code, so implementations live elsewhere and these never need tests of their own.
const INTERFACE_FILES = ["catalog/catalog.ts", "config/team-config.ts", "github/github.ts", "labels/label.ts"];

describe("interface files", () => {
  for (const file of INTERFACE_FILES) {
    it(`${file} has no runtime exports`, async () => {
      assert.deepEqual(Object.keys(await import(`../src/${file}`)), []);
    });
  }
});
