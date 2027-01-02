import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadCases } from "../../src/replay/load-cases.ts";
import type { Review, ReviewCase } from "../../src/replay/replay.ts";
import { scoreLine, scoreOf } from "../../src/replay/score.ts";
import { ROOT, realCatalog } from "../support/team.ts";

const reviewCase: ReviewCase = {
  pr: 9,
  title: "t",
  head: "h",
  finds: [
    { what: "Both find it", by: ["architect", "qa-engineer"], in: "src/a\\.ts", words: "open PR" },
    { what: "QA's", by: ["qa-engineer"], in: "test/", words: "untested" },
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

  it("holds a role only to its own items, but never calls the other role's item a false blocker", () => {
    const { known, missed, extra } = scoreOf(
      reviewCase,
      "architect",
      review(
        { file: "src/a.ts", problem: "open PR" },
        { file: "test/a.test.ts", problem: "untested" },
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
      assert.ok(what && by.length > 0 && by.every((role) => reviewers.includes(role)), what);
      assert.doesNotThrow(() => [new RegExp(file), new RegExp(words, "i")], what);
    }
  });
});
