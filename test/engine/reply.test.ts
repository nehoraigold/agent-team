import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyReply } from "../../src/engine/reply.ts";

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
