import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AskAfterClosedPr } from "../../src/engine/ask-after-closed-pr.ts";
import { engineFor } from "../support/engine.ts";
import { FakeGitHub } from "../support/fake-github.ts";

/** Issue 2 in review, with PR 9 open for it. */
const inReview = () =>
  new FakeGitHub().addIssue({ number: 2, labels: ["P2", "in review"] }).addPr({ number: 9, closes: [2] });

async function ask(github: FakeGitHub) {
  const { context, io } = await engineFor("backend", github);
  return { asked: await new AskAfterClosedPr(context).run(), lines: io.lines };
}

const untouched = (github: FakeGitHub) =>
  assert.deepEqual([github.labelsOf(2), github.commentsOn(2)], [["P2", "in review"], []]);

describe("AskAfterClosedPr", () => {
  it("asks the owner what to do when the issue's PR closed without merging, naming the PR", async () => {
    const github = inReview().closePr(9);
    assert.equal((await ask(github)).asked, 1);
    assert.deepEqual(github.labelsOf(2), ["P2", "pm: asking owner"]);
    assert.deepEqual(github.commentsOn(2), [
      "**[Automation] Needs human:** PR #9 closed without merging. What next?\n\n" +
        "- **A:** build it again\n- **B:** redo the plan\n- **C:** change the scope\n- **D:** drop it\n\n" +
        "Reply with a letter and anything the team should do differently. The PM takes it from there.",
    ]);
  });

  it("never asks twice about the same PR", async () => {
    const github = inReview().closePr(9);
    await ask(github);
    assert.equal((await ask(github)).asked, 0);
    assert.equal(github.commentsOn(2).length, 1);
  });

  it("never asks after a merge, even before GitHub closes the issue", async () => {
    const github = inReview().closePr(9, "MERGED");
    const { asked, lines } = await ask(github);
    assert.equal(asked, 0);
    assert.deepEqual(lines, ["Left #2 in review: PR #9 is merged."]);
    untouched(github);
  });

  it("goes by the PR that closed last, whatever its number", async () => {
    const both = () => inReview().addPr({ number: 10, closes: [2] });
    for (const merged of [both().closePr(9).closePr(10, "MERGED"), both().closePr(10).closePr(9, "MERGED")]) {
      assert.equal((await ask(merged)).asked, 0);
      untouched(merged);
    }
    const reopened = both().closePr(9, "MERGED").closePr(10);
    assert.equal((await ask(reopened)).asked, 1);
    assert.match(reopened.commentsOn(2)[0]!, /PR #10 closed without merging/);
  });

  it("leaves an issue that another open PR covers, by closing it or by its branch", async () => {
    const byReference = inReview()
      .closePr(9)
      .addPr({ number: 10, closes: [2] });
    const byBranch = inReview().closePr(9).addPr({ number: 10, headRef: "claude/2-again" });
    for (const github of [byReference, byBranch]) {
      assert.equal((await ask(github)).asked, 0);
      untouched(github);
    }
  });

  it("asks about an issue in review that no PR was ever linked to", async () => {
    const github = new FakeGitHub().addIssue({ number: 2, labels: ["in review"] });
    assert.equal((await ask(github)).asked, 1);
    assert.match(github.commentsOn(2)[0]!, /^\*\*\[Automation\] Needs human:\*\* This issue is in review, but no PR/);
  });

  it("leaves closed issues, other statuses and an issue with two statuses alone", async () => {
    const github = new FakeGitHub()
      .addIssue({ number: 2, labels: ["in review"], open: false })
      .addIssue({ number: 3, labels: ["qa: to do"] })
      .addIssue({ number: 4, labels: ["in review", "on hold"] });
    assert.equal((await ask(github)).asked, 0);
  });
});
