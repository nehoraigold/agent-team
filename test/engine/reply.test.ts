import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyReply, type ReplyKind } from "../../src/engine/reply.ts";
import { REPLY_ON_17 } from "../support/owner-replies.ts";

describe("classifyReply", () => {
  const cases: [string, string][] = [
    ["Approved", "approved"],
    ["approved.", "approved"],
    ["  APPROVED!  ", "approved"],
    ["Approved, but make it smaller", "approved with changes"],
    ["A, approved", "approved with changes"],
    ["I approve option B", "approved with changes"],
    ["Not approved", "other"],
    ["not yet approved", "other"],
    ["I can't approve this", "other"],
    ["I can’t approve this", "other"],
    ["never approved that", "other"],
    ["1. A\n2. No\nApproved", "approved with changes"],
    ["1. A\r\n2. No\r\nApproved", "approved with changes"],
    ["2. No \n\n  Approved", "approved with changes"],
    ["I have not\napproved this", "other"],
    ["I have not\r\napproved this", "other"],
    ["I have never\napproved this", "other"],
    ["I can't\napprove this", "other"],
    ["No approved", "other"],
    ["No\nNot approved", "other"],
    ["Make the button bigger", "other"],
    ["disapproved", "other"],
    ["approval pending", "other"],
    ["", "other"],
  ];
  for (const [reply, kind] of cases)
    it(`reads ${JSON.stringify(reply)} as ${kind}`, () => assert.equal(classifyReply(reply), kind));

  const signingAnswers = [
    "1. A, 2. B, approved",
    "1. A\n2. B\n\nApproved",
    "1. A\r\n2. B\r\n\r\nApproved",
    "1. B, not A\n2. A\n\napproved",
    "2. B, approved",
    "1. Approved",
  ];
  for (const reply of signingAnswers)
    it(`AC-1: signs off with changes on the numbered answer ${JSON.stringify(reply)}`, () =>
      assert.equal(classifyReply(reply), "approved with changes"));

  const unsignedAnswers = ["1. A, 2. B", "1. A, 2. B, not approved", "1. A\n2. B\n\nnot yet approved"];
  for (const reply of unsignedAnswers)
    it(`AC-2: doesn't sign off on the numbered answer ${JSON.stringify(reply)}`, () =>
      assert.equal(classifyReply(reply), "other"));
});

describe("classifyReply approves only a reply that starts by approving (#30)", () => {
  function reads(acceptanceCase: string, kind: ReplyKind, replies: readonly string[]) {
    for (const reply of replies)
      it(`${acceptanceCase}: reads ${JSON.stringify(reply)} as ${kind}`, () =>
        assert.equal(classifyReply(reply), kind));
  }

  it("AC-1: reads the owner's reply on #17 as other", () => assert.equal(classifyReply(REPLY_ON_17), "other"));

  reads("AC-5", "other", [
    "Rework this. Release only once the release PR is approved.",
    "Please get the design approved first",
    "Looks good, approved",
    "OK, approved",
    "**Approved**",
    "> Do you approve this plan?\n\nApproved",
    "No\nApproved",
    "A, but not approved",
  ]);

  reads("AC-6", "approved", ["\n\nApproved\n\n"]);
  reads("AC-6", "approved with changes", [
    "I approve",
    "I approved",
    "option B, approved",
    "yes, approved",
    "Approved 👍",
    "Approved. 1. A, but smaller, 2. B",
  ]);

  reads("AC-7", "approved with changes", [
    "1. A - but configurable\n2. A\nApproved",
    "1. A, but rename it, 2. B, approved",
    "1. A\n2. B, but smaller\n\nApproved",
    "1. A\r\n2. B, but smaller\r\n\r\nApproved",
    "1. A\n2. B, but smaller\n   \nApproved",
    "1. No, keep it\n\nApproved",
    "1) A, 2) B, approved",
  ]);

  reads("AC-8", "approved with changes", ["1. A, but ship it in 1.2.0, 2. B, approved"]);

  reads("AC-9", "other", [
    "1. A\n2. B, but smaller\nApproved",
    "1. A\n2. B, but smaller\n\nAnd rename it\n\nApproved",
    "1. A, 2. B, but smaller, approved",
    "1. A, 2. B, once that PR is approved, tag it",
    "1. A\n2. B, but I have not\napproved this",
    "1. A, 2. No, approved",
    "1. Rework this, 2. B, approved",
    "1. I don't want this\n2. B\n\nApproved",
  ]);

  reads("AC-10", "other", [" \n\t ", "👍", "1.", "1. A, 2."]);
});
