import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isProtectedPath, matchesAny, matchesPattern } from "../../src/engine/paths.ts";
import { ALWAYS_PROTECTED } from "../../src/team/team.ts";

describe("isProtectedPath", () => {
  it("protects a file at the repo's root under a pattern for any folder (#79)", () =>
    assert.deepEqual(
      ["schema.sql", "db/schema.sql", "schema.ts"].map((path) => isProtectedPath(path, ["**/*.sql"])),
      [true, true, false],
    ));

  it("covers .github/ and .claude/ in every repo, and nothing else by default", () => {
    const paths = [".github/workflows/ci.yml", ".claude/agents/x.md", "github/x", "src/.github/x", ".githubx/y"];
    assert.deepEqual(
      paths.map((path) => isProtectedPath(path, ALWAYS_PROTECTED)),
      [true, true, false, false, false],
    );
  });

  it("covers a repo's own patterns too", () =>
    assert.deepEqual(
      ["catalog/trust.yml", "catalog/stages.yml", "bin/set-status"].map((path) =>
        isProtectedPath(path, [...ALWAYS_PROTECTED, "catalog/trust.yml", "bin/"]),
      ),
      [true, false, true],
    ));
});

describe("matchesPattern", () => {
  const cases: [string, string, boolean][] = [
    ["lib/ui/button.dart", "lib/ui/", true],
    ["lib/uix/button.dart", "lib/ui/", false],
    ["src/lib/ui/button.dart", "lib/ui/", false],
    ["test/ui/goldens/a.png", "test/**/goldens/", true],
    ["test/goldens/a.png", "test/**/goldens/", true],
    ["test/mygoldens/a.png", "test/**/goldens/", false],
    ["a.sql", "**/*.sql", true],
    ["db/a.sql", "**/*.sql", true],
    ["db/x/a.sql", "**/*.sql", true],
    ["a.sqlx/b", "**/*.sql/", false],
    [".env", "**/.env", true],
    ["my.env", "**/.env", false],
    ["x", "**/**/x", true],
    ["a/b/x", "**/**/x", true],
    ["ab", "a**/b", false],
    ["a1/2/b", "a**/b", true],
    ["docs/a/b.md", "docs/**", true],
    ["README.md", "**/", true],
    ["test/a/b/goldens/a.png", "test/**/goldens/", true],
    ["lib/screens/home.dart", "lib/*/home.dart", true],
    ["lib/a/b/home.dart", "lib/*/home.dart", false],
    ["docs/a.md", "docs/a.md", true],
    ["docsXa.md", "docs.a.md", false],
  ];
  for (const [path, pattern, expected] of cases) {
    it(`${pattern} ${expected ? "matches" : "doesn't match"} ${path}`, () =>
      assert.equal(matchesPattern(path, pattern), expected));
  }

  it("matchesAny looks at every path and pattern", () => {
    assert.equal(matchesAny(["a.txt", "lib/ui/x"], ["docs/", "lib/ui/"]), true);
    assert.equal(matchesAny(["a.txt"], ["docs/"]), false);
    assert.equal(matchesAny(["a.txt"], []), false);
  });
});
