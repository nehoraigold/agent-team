import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FIXED_STATUSES, STATES, formatStatus, parseStatus } from "../src/status/status.ts";

describe("parseStatus and formatStatus", () => {
  for (const state of STATES) {
    it(`round-trips "architect: ${state}"`, () => {
      const status = parseStatus(`architect: ${state}`);
      assert.deepEqual(status, { kind: "role", handle: "architect", state });
      assert.equal(formatStatus(status!), `architect: ${state}`);
    });
  }

  for (const name of FIXED_STATUSES) {
    it(`round-trips "${name}"`, () => assert.equal(formatStatus(parseStatus(name)!), name));
  }

  const notStatuses = [
    "",
    "architect",
    "architect: done",
    "Architect: to do",
    "architect:to do",
    "architect:  to do",
    "architect: to do ",
    " owner: to do",
    "on-hold",
    "in-review",
    "P1",
    "type: bug",
    "ready-for-dev",
    "1pm: to do",
  ];
  for (const label of notStatuses)
    it(`doesn't read "${label}" as a status`, () => assert.equal(parseStatus(label), undefined));

  it("reads any lowercase handle: the team decides which exist", () => {
    assert.deepEqual(parseStatus("review: asking owner"), { kind: "role", handle: "review", state: "asking owner" });
  });
});
