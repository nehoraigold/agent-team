import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PatternError, matchFrom, matchTo, parsePattern, type Bindings } from "../src/status/status-pattern.ts";
import { parseStatus, type Status } from "../src/status/status.ts";

const status = (label: string): Status => parseStatus(label)!;
const bindings: Bindings = {
  r: "pm",
  next: ["architect", "developer"],
  any: ["pm", "architect", "developer"],
  gate: ["designer"],
};

describe("parsePattern", () => {
  const valid: [string, object][] = [
    ["none", { kind: "none" }],
    ["*", { kind: "any" }],
    ["owner: to do", { kind: "fixed", name: "owner: to do" }],
    ["in review", { kind: "fixed", name: "in review" }],
    ["‹r›: working", { kind: "role", role: { variable: "r" }, state: "working" }],
    ["‹next›: to do", { kind: "role", role: { variable: "next" }, state: "to do" }],
    ["‹any›: backlog", { kind: "role", role: { variable: "any" }, state: "backlog" }],
    ["‹gate›: asking owner", { kind: "role", role: { variable: "gate" }, state: "asking owner" }],
    ["‹gated›: asking owner", { kind: "role", role: { variable: "gated" }, state: "asking owner" }],
    ["pm: asking owner", { kind: "role", role: { handle: "pm" }, state: "asking owner" }],
  ];
  for (const [text, pattern] of valid) it(`reads "${text}"`, () => assert.deepEqual(parsePattern(text), pattern));

  for (const text of ["", "anything", "‹who›: to do", "‹r›:to do", "pm: done", "PM: to do"]) {
    it(`rejects "${text}"`, () => assert.throws(() => parsePattern(text), PatternError));
  }
});

describe("matchFrom", () => {
  const cases: [string, string | undefined, string | undefined][] = [
    ["none", undefined, ""],
    ["none", "pm: to do", undefined],
    ["*", undefined, undefined],
    ["*", "architect: blocked", "architect"],
    ["*", "in review", ""],
    ["owner: to do", "owner: to do", ""],
    ["owner: to do", "in review", undefined],
    ["owner: to do", "pm: to do", undefined],
    ["‹r›: working", "qa: working", "qa"],
    ["‹r›: working", "qa: to do", undefined],
    ["‹r›: working", "owner: to do", undefined],
    ["‹r›: working", undefined, undefined],
    ["pm: working", "pm: working", "pm"],
    ["pm: working", "qa: working", undefined],
  ];
  for (const [pattern, current, bound] of cases) {
    it(`"${pattern}" from ${current ?? "no status"} binds ${JSON.stringify(bound)}`, () =>
      assert.equal(matchFrom(parsePattern(pattern), current === undefined ? undefined : status(current)), bound));
  }
});

describe("matchTo", () => {
  const cases: [string, string, boolean, Bindings?][] = [
    ["none", "pm: to do", false],
    ["*", "pm: to do", false],
    ["in review", "in review", true],
    ["in review", "owner: to do", false],
    ["in review", "pm: to do", false],
    ["‹r›: to do", "pm: to do", true],
    ["‹r›: to do", "qa: to do", false],
    ["‹r›: to do", "pm: working", false],
    ["‹r›: to do", "in review", false],
    ["‹r›: blocked", "pm: blocked", false, { ...bindings, r: "" }],
    ["‹next›: to do", "architect: to do", true],
    ["‹next›: to do", "qa: to do", false],
    ["‹any›: backlog", "developer: backlog", true],
    ["‹any›: backlog", "designer: backlog", false],
    ["‹gate›: asking owner", "designer: asking owner", true],
    ["‹gate›: asking owner", "architect: asking owner", false],
    ["‹gated›: to do", "pm: to do", true],
    ["‹gated›: to do", "qa: to do", false],
    ["developer: working", "developer: working", true],
    ["developer: working", "qa: working", false],
  ];
  for (const [pattern, target, expected, bound = bindings] of cases) {
    it(`"${pattern}" ${expected ? "matches" : "doesn't match"} "${target}" (r=${JSON.stringify(bound.r)})`, () =>
      assert.equal(matchTo(parsePattern(pattern), status(target), bound), expected));
  }
});
