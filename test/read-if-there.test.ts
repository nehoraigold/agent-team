import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import { readIfThere } from "../src/cli/read-if-there.ts";
import { ROOT } from "./support/team.ts";

it("readIfThere gives undefined only for a file that isn't there", async () => {
  assert.match((await readIfThere(join(ROOT, "README.md")))!, /agent-team/);
  assert.equal(await readIfThere(join(ROOT, "no-such-file")), undefined);
  await assert.rejects(readIfThere(ROOT), /EISDIR/);
});
