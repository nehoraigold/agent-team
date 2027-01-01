import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyReply, type ReplyKind } from "../../src/engine/reply.ts";
import { REPLY_ON_17 } from "../support/owner-replies.ts";

describe('classifyReply signs off only on a first line that is exactly "approved"', () => {
  function reads(kind: ReplyKind, replies: readonly string[]) {
    for (const reply of replies)
      it(`reads ${JSON.stringify(reply)} as ${kind}`, () => assert.equal(classifyReply(reply), kind));
  }

  reads("approved", ["approved", "Approved", "APPROVED.", "  Approved  ", "\n\nApproved\n\n", "approved\r\n\r\n"]);

  reads("approved with changes", [
    "Approved\nMake it smaller.",
    "approved.\n1. A\n2. B",
    "Approved\r\n1. A\r\n2. B",
    "Approved\n\nBut keep the old labels.",
    "Approved  \nMake it smaller.",
  ]);

  reads("other", [
    "",
    "Make the button bigger",
    "Approved, but make it smaller",
    "Approved!",
    "I approve",
    "A, approved",
    "1. A, 2. B, approved",
    "1. A\n2. B\napproved",
    "Looks good, approved",
    "Not approved",
    "not approved\nApproved",
    "**Approved**",
    "> Do you approve this plan?\n\nApproved",
    "disapproved",
    "approval pending",
  ]);

  it('reads the owner\'s reply on #17, which mentions "approved" about something else, as other', () =>
    assert.equal(classifyReply(REPLY_ON_17), "other"));
});
