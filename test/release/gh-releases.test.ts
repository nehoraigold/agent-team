import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GhReleases } from "../../src/github/gh-releases.ts";
import { fakeGh } from "../support/fakes.ts";

const answering = (answers: Record<string, unknown>) =>
  fakeGh((args) => {
    const path = args.find((arg) => arg.startsWith("repos/"))!.replace("repos/{owner}/{repo}/", "");
    if (!(path in answers)) throw new Error(`HTTP 404: ${path}`);
    return JSON.stringify(answers[path]);
  });

describe("GhReleases", () => {
  it("reads an open and a merged PR, and tells a fork's or a deleted fork's apart", async () => {
    const raw = {
      number: 9,
      state: "open",
      merged: false,
      merge_commit_sha: "test merge",
      merged_by: null,
      user: { login: "owner" },
      base: { ref: "main", repo: { full_name: "o/r", owner: { login: "owner" } } },
      head: { ref: "release/v1.0.0", sha: "h", repo: { full_name: "o/r" } },
    };
    const gh = answering({
      "pulls/9": raw,
      "pulls/10": { ...raw, state: "closed", merged: true, merge_commit_sha: "m", merged_by: { login: "owner" } },
      "pulls/11": { ...raw, head: { ...raw.head, repo: null } },
    });
    const releases = new GhReleases(gh);
    assert.deepEqual(await releases.pull(9), {
      number: 9,
      repoOwner: "owner",
      author: "owner",
      fromFork: false,
      base: "main",
      headRef: "release/v1.0.0",
      headSha: "h",
      open: true,
    });
    assert.deepEqual((await releases.pull(10)).merge, { sha: "m", by: "owner" });
    assert.equal((await releases.pull(11)).fromFork, true);
  });

  it("lists tags with their commits, and what a branch lacks across pages", async () => {
    const commits = (...messages: string[]) => ({ commits: messages.map((message) => ({ commit: { message } })) });
    const gh = answering({
      "tags?per_page=100": [[{ name: "v1.0.0", commit: { sha: "a" } }], [{ name: "v0.1.0", commit: { sha: "b" } }]],
      "compare/h...m^?per_page=100": [commits("One (#1)\n\nbody"), commits("Two")],
    });
    const releases = new GhReleases(gh);
    assert.deepEqual(await releases.tags(), [
      { name: "v1.0.0", sha: "a" },
      { name: "v0.1.0", sha: "b" },
    ]);
    assert.deepEqual(await releases.missingFrom("h", "m^"), ["One (#1)", "Two"]);
  });

  it("counts tags as protected only by an active ruleset that covers every tag and every change", async () => {
    const full = {
      conditions: { ref_name: { include: ["~ALL"], exclude: [] as string[] } },
      rules: [{ type: "creation" }, { type: "update" }, { type: "deletion" }],
    };
    const isProtected = (ruleset: typeof full, enforcement = "active") =>
      new GhReleases(
        answering({ "rulesets?targets=tag&per_page=100": [[{ id: 5, enforcement }]], "rulesets/5": ruleset }),
      ).tagsAreProtected();
    assert.equal(await isProtected(full), true);
    assert.equal(await isProtected(full, "evaluate"), false);
    assert.equal(await isProtected({ ...full, rules: full.rules.slice(1) }), false);
    assert.equal(
      await isProtected({ ...full, conditions: { ref_name: { include: ["refs/tags/v*"], exclude: [] } } }),
      false,
    );
    assert.equal(
      await isProtected({ ...full, conditions: { ref_name: { include: ["~ALL"], exclude: ["x"] } } }),
      false,
    );
  });

  it("reads a file at a commit", async () => {
    const gh = answering({ "contents/CHANGELOG.md?ref=m": { content: Buffer.from("## é\n").toString("base64") } });
    assert.equal(await new GhReleases(gh).fileAt("CHANGELOG.md", "m"), "## é\n");
  });

  it("creates a tag, then a release for it, and finds a published release but not a draft", async () => {
    const gh = answering({
      "git/refs": {},
      releases: { html_url: "page" },
      "releases?per_page=100": [
        [
          { tag_name: "v1.0.0", draft: false, html_url: "old page" },
          { tag_name: "v1.1.0", draft: true, html_url: "draft" },
        ],
      ],
    });
    const releases = new GhReleases(gh);
    await releases.createTag({ name: "v1.1.0", sha: "m" });
    assert.equal(await releases.create("v1.1.0", "- New."), "page");
    assert.deepEqual(
      gh.calls.map(({ input }) => JSON.parse(input!)),
      [
        { ref: "refs/tags/v1.1.0", sha: "m" },
        { tag_name: "v1.1.0", name: "v1.1.0", body: "- New." },
      ],
    );
    assert.equal(await releases.urlOf("v1.0.0"), "old page");
    assert.equal(await releases.urlOf("v1.1.0"), undefined);
  });
});
