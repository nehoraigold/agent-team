import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { main } from "../../src/cli/release.ts";
import type { ReleasePull } from "../../src/github/releases.ts";
import { changelogSections } from "../../src/release/changelog.ts";
import { isReleaseFile } from "../../src/release/release-files.ts";
import { isHigher, parseVersion } from "../../src/release/version.ts";
import { FakeGitHub } from "../support/fake-github.ts";
import { fakeIo } from "../support/fakes.ts";

const HEAD = "head";
const MERGE = "merge";
const LOG = "# Changelog\n\n## Unreleased\n\n## v1.0.0\n\n- First.\n";
const PAGE = "https://github.com/o/r/releases/tag/v1.0.0";

/** A release PR for v1.0.0 that passes every check, open or merged, with the fields a case changes. */
function releasePr(merged: boolean, fields: Partial<ReleasePull> = {}) {
  const github = new FakeGitHub().addPr({ number: 9, files: ["CHANGELOG.md", "docs/PRODUCT.md"] });
  github.releases.pulls.set(9, {
    number: 9,
    repoOwner: "owner",
    author: "owner",
    fromFork: false,
    base: "main",
    headRef: "release/v1.0.0",
    headSha: HEAD,
    open: !merged,
    ...(merged && { merge: { sha: MERGE, by: "owner" } }),
    ...fields,
  });
  for (const sha of [HEAD, MERGE]) github.releases.changelogs.set(sha, LOG);
  return github;
}

async function release(action: string, github: FakeGitHub, ...args: string[]) {
  const io = fakeIo({}, github);
  const code = await main([action, ...(args.length ? args : ["9"])], io);
  return { code, out: io.lines, error: io.errors.join("\n") };
}

describe("release check", () => {
  it("passes a docs-only PR that holds everything on main, without changing anything", async () => {
    const github = releasePr(false);
    github.releases.tagList.push({ name: "v0.9.9", sha: "x" }, { name: "nightly", sha: "y" });
    const { code, out } = await release("check", github);
    assert.deepEqual([code, out], [0, ["PR #9 is ready. Merging it releases v1.0.0."]]);
    assert.equal(github.releases.tagList.length, 2);
    assert.equal(github.releases.published.size, 0);
  });

  const problems: [string, Partial<ReleasePull>, (github: FakeGitHub) => void, RegExp][] = [
    ["a closed PR", { open: false }, () => {}, /it isn't open/],
    ["someone else's PR", { author: "claude[bot]" }, () => {}, /the owner didn't open it/],
    ["a fork's PR", { fromFork: true }, () => {}, /the owner didn't open it/],
    ["another base", { base: "next" }, () => {}, /it merges into next, not main/],
    [
      "a code change",
      {},
      (g) => g.files.set(9, ["docs/a.md", "roles/qa-engineer.md"]),
      /it changes roles\/qa-engineer/,
    ],
    ["no entries", {}, (g) => g.releases.changelogs.set(HEAD, "## v1.0.0\n\n"), /no entries under "## v1\.0\.0"/],
    [
      "entries left as unreleased",
      {},
      (g) => g.releases.changelogs.set(HEAD, `${LOG}\n## Unreleased: v2.0.0\n- Later.\n`),
      /still has entries under "## Unreleased: v2\.0\.0"/,
    ],
    [
      "a second heading for its version",
      {},
      (g) => g.releases.changelogs.set(HEAD, `## Unreleased\n\n## v1.0.0\n\n- Late.\n\n${LOG}`),
      /has 2 headings "## v1\.0\.0", and only one can be released/,
    ],
    [
      "its tag taken",
      {},
      (g) => g.releases.tagList.push({ name: "v1.0.0", sha: "x" }),
      /v1\.0\.0 already exists, on x/,
    ],
    ["a higher tag", {}, (g) => g.releases.tagList.push({ name: "v1.0.1", sha: "x" }), /isn't higher than v1\.0\.1/],
    [
      "a commit on main it lacks",
      {},
      (g) => g.releases.missing.set(`${HEAD}...main`, ["Add X (#8)"]),
      /its branch doesn't have "Add X \(#8\)"/,
    ],
    ["unprotected tags", {}, (g) => void (g.releases.protectedTags = false), /no ruleset stops agents/],
  ];
  for (const [what, fields, change, message] of problems) {
    it(`refuses ${what}`, async () => {
      const github = releasePr(false, fields);
      change(github);
      const { code, out, error } = await release("check", github);
      assert.deepEqual([code, out], [1, []]);
      assert.match(error, message);
      assert.equal(error.split("\n").length, 2, error);
    });
  }

  it("refuses a branch that names no version", async () => {
    for (const headRef of ["platform/x", "release/v1.0.0-rc1"])
      assert.equal(
        (await release("check", releasePr(false, { headRef }))).error,
        "PR #9's branch isn't named release/vX.Y.Z.",
      );
  });

  it("lists every problem at once", async () => {
    const github = releasePr(false, { base: "next", author: "x" });
    assert.equal((await release("check", github)).error.split("\n- ").length, 3);
  });
});

describe("release publish", () => {
  it("tags the merge commit and releases that version's entries", async () => {
    const github = releasePr(true);
    assert.deepEqual((await release("publish", github)).out, [`Published: ${PAGE}`]);
    assert.deepEqual(github.releases.tagList, [{ name: "v1.0.0", sha: MERGE }]);
    assert.deepEqual([...github.releases.published], [["v1.0.0", "- First."]]);
  });

  it("finishes an interrupted run, and changes nothing when it's all done", async () => {
    const github = releasePr(true);
    github.releases.tagList.push({ name: "v1.0.0", sha: MERGE });
    for (let run = 0; run < 2; run++) assert.equal((await release("publish", github)).code, 0);
    assert.equal(github.releases.tagList.length, 1);
    github.releases.create = () => assert.fail("it's already released");
    assert.deepEqual((await release("publish", github)).out, [`Published: ${PAGE}`]);
  });

  const refused: [string, FakeGitHub, RegExp][] = [
    ["an unmerged PR", releasePr(false), /PR #9 isn't merged/],
    ["a PR someone else merged", releasePr(true, { merge: { sha: MERGE, by: "x" } }), /x merged it, not the owner/],
  ];
  const late = releasePr(true);
  late.releases.missing.set(`${HEAD}...${MERGE}^`, ["Sneak in (#8)"]);
  refused.push(["a change that merged while the PR was open", late, /doesn't have "Sneak in/]);
  const moved = releasePr(true);
  moved.releases.tagList.push({ name: "v1.0.0", sha: "elsewhere" });
  refused.push(["a tag on another commit", moved, /already exists, on elsewhere/]);
  for (const [what, github, message] of refused) {
    it(`refuses ${what}, and publishes nothing`, async () => {
      const tags = [...github.releases.tagList];
      const { code, error } = await release("publish", github);
      assert.equal(code, 1);
      assert.match(error, message);
      assert.deepEqual(github.releases.tagList, tags);
      assert.equal(github.releases.published.size, 0);
    });
  }
});

it("release prints its usage for a wrong command", async () => {
  for (const args of [
    ["tag", "9"],
    ["check", "9", "10"],
  ])
    assert.match((await release(args[0]!, new FakeGitHub(), ...args.slice(1))).error, /^Usage: release check\|publish/);
  assert.match((await release("check", new FakeGitHub(), "x")).error, /positive whole number/);
});

describe("versions, changelog sections and release files", () => {
  it("reads only vX.Y.Z, and compares by number", () => {
    for (const text of ["v1", "1.0.0", "v1.0", "v01.0.0", "v1.0.0-rc1", "v1.0.0 "])
      assert.equal(parseVersion(text), undefined);
    const higher = (a: string, b: string) => isHigher(parseVersion(a)!, parseVersion(b)!);
    assert.ok(higher("v1.10.0", "v1.9.0") && higher("v2.0.0", "v1.9.9") && higher("v1.0.1", "v1.0.0"));
    assert.ok(!higher("v1.0.0", "v1.0.0") && !higher("v1.2.0", "v2.0.0"));
  });

  it("splits a changelog by its second-level headings", () => {
    assert.deepEqual(changelogSections("# Log\nintro\n## Unreleased\n\n## v1.0.0\n- a\n### More\n- b\n## v1.0.0\n"), [
      { heading: "Unreleased", body: "" },
      { heading: "v1.0.0", body: "- a\n### More\n- b" },
      { heading: "v1.0.0", body: "" },
    ]);
  });

  it("counts only documentation that changes nothing agents or calling repos do", () => {
    for (const path of ["CHANGELOG.md", "README.md", "CONTRACT.md", "docs/a/b.md"])
      assert.ok(isReleaseFile(path), path);
    for (const path of ["WORKFLOW.md", "CLAUDE.md", "roles/qa-engineer.md", "templates/CHANGELOG.md", "docs.ts"])
      assert.ok(!isReleaseFile(path), path);
  });
});
