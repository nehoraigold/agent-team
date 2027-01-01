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
    ["Make the button bigger", "other"],
    ["disapproved", "other"],
    ["approval pending", "other"],
    ["", "other"],
  ];
  for (const [reply, kind] of cases)
    it(`reads ${JSON.stringify(reply)} as ${kind}`, () => assert.equal(classifyReply(reply), kind));
});
