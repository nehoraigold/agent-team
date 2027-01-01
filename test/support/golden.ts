import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ROOT } from "./team.ts";

/**
 * Compares text with test/golden/<name>. Golden files are the readable, reviewed record of every possible case:
 * a rule change shows up as a diff in the PR. Run with UPDATE_GOLDEN=1 to rewrite them after an intended change.
 */
export async function assertGolden(name: string, actual: string): Promise<void> {
  const path = join(ROOT, "test", "golden", name);
  if (process.env.UPDATE_GOLDEN === "1") await writeFile(path, actual);
  assert.equal(
    actual,
    await readFile(path, "utf8"),
    `${name} changed. If that's intended, run UPDATE_GOLDEN=1 npm test.`,
  );
}
