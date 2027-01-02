import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { parse } from "yaml";
import { ROOT } from "./support/team.ts";

describe("every skill", async () => {
  const folder = join(ROOT, ".claude", "skills");
  const skills = await Promise.all(
    (await readdir(folder)).map(async (name) => {
      const text = await readFile(join(folder, name, "SKILL.md"), "utf8");
      return { name, frontmatter: parse(text.split("---\n")[1]!) };
    }),
  );

  // CI agents check out this repo, and its skills act as the owner: they file issues, move pins and release.
  it("starts only when a person types it", () => {
    for (const { name, frontmatter } of skills) assert.equal(frontmatter["disable-model-invocation"], true, name);
  });

  it("pre-approves no pattern of a git command whose --output writes a file", () => {
    for (const { name, frontmatter } of skills)
      assert.doesNotMatch(frontmatter["allowed-tools"] ?? "", /Bash\(git (show|log|diff)[^)]*\*/, name);
  });
});
