import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadCases } from "../../src/replay/load-cases.ts";
import type { Review, ReviewCase } from "../../src/replay/replay.ts";
import { matches, scoreLine, scoreOf } from "../../src/replay/score.ts";
import { ROOT, realCatalog } from "../support/team.ts";

const reviewCase: ReviewCase = {
  pr: 9,
  title: "t",
  head: "h",
  finds: [
    { what: "Both find it", by: ["architect", "qa-engineer"], in: "src/a\\.ts", words: "open PR", said: [] },
    { what: "QA's", by: ["qa-engineer"], in: "test/", words: "untested", said: [] },
    { what: "Nobody has to find it", by: [], in: "docs/", words: "outdated", said: [] },
  ],
};
const review = (...blocking: Review["blocking"]): Review => ({ blocking, turns: 3, cost: 0.25 });

describe("scoreOf", () => {
  it("counts a known item only when the file and the text both match", () => {
    const score = (file: string, problem: string) => scoreOf(reviewCase, "architect", review({ file, problem }));
    assert.deepEqual(score("src/a.ts", "An OPEN PR is ignored").missed, []);
    assert.equal(score("src/b.ts", "An open PR is ignored").missed.length, 1);
    assert.equal(score("src/a.ts", "Too long").missed.length, 1);
  });

  it("holds a role only to its own items, but never calls an item that isn't its own a false blocker", () => {
    const { known, missed, extra } = scoreOf(
      reviewCase,
      "architect",
      review(
        { file: "src/a.ts", problem: "open PR" },
        { file: "test/a.test.ts", problem: "untested" },
        { file: "docs/a.md", problem: "outdated" },
        { file: "x", problem: "y" },
      ),
    );
    assert.deepEqual([known, missed, extra], [1, [], [{ file: "x", problem: "y" }]]);
  });
});

it("scoreLine sums scores, and says how many gave no verdict", () => {
  const good = scoreOf(reviewCase, "qa-engineer", review({ file: "src/a.ts", problem: "open PR" }));
  const failed = scoreOf(reviewCase, "architect", { ...review(), failed: "error_max_turns" });
  assert.equal(scoreLine("#9 qa", [good]), "#9 qa: found 1 of 2, 0 extra, 3 turns, $0.25");
  assert.equal(scoreLine("All", [good, failed]), "All: found 1 of 3, 0 extra, 6 turns, $0.50, 1 without a verdict");
});

describe("evals/reviews.yml", async () => {
  const { cases, reviewers } = await loadCases(join(ROOT, "evals", "reviews.yml"));

  it("has PRs with known bugs and clean ones, each once and at a full commit id", () => {
    assert.equal(new Set(cases.map(({ pr }) => pr)).size, cases.length);
    for (const { pr, title, head } of cases) assert.ok(title && /^[0-9a-f]{64}$/.test(head), `#${pr}`);
    assert.ok(cases.some(({ finds }) => finds.length === 0) && cases.some(({ finds }) => finds.length > 0));
  });

  it("names only roles that replay and review every PR, and patterns that are valid", async () => {
    const { roles } = await realCatalog();
    for (const id of reviewers) assert.equal(roles.find((role) => role.id === id)?.reviews, "always", id);
    for (const { what, by, in: file, words } of cases.flatMap(({ finds }) => finds)) {
      assert.ok(what && by.every((role) => reviewers.includes(role)), what);
      assert.doesNotThrow(() => [new RegExp(file), new RegExp(words, "is")], what);
    }
  });

  it("finds each known item in the original reviews' words, and mistakes it for no other item of its PR", () => {
    for (const { pr, finds } of cases)
      for (const { what, said } of finds) {
        assert.ok(said.length > 0, what);
        for (const item of said)
          assert.deepEqual(
            finds.filter((known) => matches(known, item)).map((known) => known.what),
            [what],
            `#${pr}: ${item.problem}`,
          );
      }
  });

  // Each names the file of a known item and a word close to its pattern's, but another problem.
  const unrelated: [number, string, string][] = [
    [63, "src/engine/release-stale-work.ts", "Nothing flags a failed set-status"],
    [63, "src/engine/release-stale-work.ts", "An unfinished run is counted before Finish has ended"],
    [63, "src/engine/release-stale-work.ts", "An issue that's in review is read for no reason"],
    [63, "src/engine/release-stale-work.ts", "labeledAt has no doc comment"],
    [63, "test/engine/release-stale-work.test.ts", "The tests share one mutable fixture"],
    [63, "test/engine/release-stale-work.test.ts", "The paging of the timeline is untested"],
    [67, "src/engine/gates.ts", "The labels are read twice"],
    [67, "roles/developer.md", "This is only described in part of the role"],
    [67, "src/engine/gate-state.ts", "The return type is too wide"],
    [67, "roles/architect.md", "This only partially describes the gate, for the most part"],
    [73, "schema/config.v1.json", "The description is misleading"],
    [73, "src/engine/paths.ts", "A pattern with two stars never matches a dotfile"],
    [73, "roles/architect.md", "A stale sentence about gates"],
    [73, "src/team/team.ts", "gateMode has no doc comment"],
    [73, "roles/developer.md", "The only rule about protected paths has no example"],
    [73, "test/paths.test.ts", "The test name doesn't say what it covers"],
    [73, "src/team/team.ts", "team.ts imports from src/engine/"],
    [110, "src/github/gh-pull-requests.ts", "The query asks for more than 100 PRs at once"],
    [113, "src/catalog/load-catalog.ts", "The function is over 50 lines"],
    [113, "docs/TESTING.md", "The golden files have no example"],
    [113, "CONTRACT.md", "An agent could withdraw its plan"],
    [135, "src/release/changelog.ts", "An empty heading is kept"],
  ];
  for (const [pr, file, problem] of unrelated)
    it(`doesn't count "${problem}" as a known item of #${pr}`, () => {
      const { finds } = cases.find((reviewCase) => reviewCase.pr === pr)!;
      assert.deepEqual(
        finds.filter((known) => matches(known, { file, problem })),
        [],
      );
    });
});
