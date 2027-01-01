import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { byPriority, dependenciesOf, isUrgent, priorityRank } from "../src/issues/issue-facts.ts";

describe("dependenciesOf", () => {
  it("reads every Depends on line, in any case and indentation", () =>
    assert.deepEqual(dependenciesOf("Intro #1\nDepends on: #3, #4\n  depends ON: #9\nPart of #2"), [3, 4, 9]));

  it("is empty without one", () => assert.deepEqual(dependenciesOf(""), []));
});

describe("priority", () => {
  it("ranks P0 first and no priority last", () => {
    assert.deepEqual([["P3"], ["x"], ["P0", "P2"], ["P1"]].map(priorityRank), [3, 4, 0, 1]);
  });

  it("calls P0 and P1 urgent", () => {
    assert.deepEqual([["P0"], ["P1"], ["P2"], []].map(isUrgent), [true, true, false, false]);
  });

  it("sorts by priority, then oldest first", () => {
    const issues = [
      { number: 5, labels: ["P2"] },
      { number: 2, labels: ["P2"] },
      { number: 9, labels: ["P0"] },
      { number: 1, labels: [] },
    ];
    assert.deepEqual(
      issues.sort(byPriority).map((issue) => issue.number),
      [9, 2, 5, 1],
    );
  });
});
