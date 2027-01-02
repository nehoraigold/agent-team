import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ProtectedPaths } from "../../src/engine/protected-paths.ts";
import { ReviewRounds } from "../../src/engine/review-rounds.ts";
import { parseVerdict, reviewRounds, reviewersFor, skippedByOwner } from "../../src/engine/reviews.ts";
import type { TimelineEvent } from "../../src/github/issues.ts";
import { FakeGitHub } from "../support/fake-github.ts";
import { BOT, ENGINE, OWNER, engineFor } from "../support/engine.ts";
import { Team } from "../../src/team/team.ts";
import { teamFor } from "../support/team.ts";

const TRUST = { bot: BOT, engine: ENGINE, delegates: [] };

const pr = (labels: string[] = [], draft = false) => ({
  number: 9,
  title: "t",
  url: "https://github.com/o/r/pull/9",
  author: "claude[bot]",
  draft,
  fromFork: false,
  headRef: "b",
  baseRef: "main",
  headSha: "s",
  labels,
  mergeable: "MERGEABLE" as const,
  closes: [],
});

describe("reviewersFor", async () => {
  const app = await teamFor("app");
  const backend = await teamFor("backend");
  const ids = (roles: readonly { id: string }[]) => roles.map((role) => role.id);

  it("asks QA, the architect and the security engineer on every PR", () =>
    assert.deepEqual(ids(reviewersFor(app, pr(), ["README.md"], false)), [
      "architect",
      "qa-engineer",
      "security-engineer",
    ]));

  it("adds the designer when the PR changes a design path", () =>
    assert.deepEqual(ids(reviewersFor(app, pr(), ["test/x/goldens/a.png"], false)), [
      "designer",
      "architect",
      "qa-engineer",
      "security-engineer",
    ]));

  it("never asks the designer where design is off", () =>
    assert.deepEqual(ids(reviewersFor(backend, pr(), ["lib/ui/a"], false)), [
      "architect",
      "qa-engineer",
      "security-engineer",
    ]));

  it("asks nobody on a draft", () => {
    assert.deepEqual(reviewersFor(app, pr([], true), [], false), []);
    assert.deepEqual(reviewersFor(app, pr([], true), [], true), []);
  });

  it("asks only the security engineer on an agent's skipped PR, and nobody on the owner's (#10)", () => {
    assert.deepEqual(ids(reviewersFor(app, pr(), ["lib/ui/a"], true)), ["security-engineer"]);
    assert.deepEqual(reviewersFor(app, { ...pr(), author: OWNER }, ["lib/ui/a"], true), []);
  });

  it("leaves the security engineer out where the repo switched that review off (#10)", () => {
    const off = new Team(app.catalog, { ...app.config, reviews: { "security-engineer": false } });
    assert.deepEqual(ids(reviewersFor(off, pr(), ["README.md"], false)), ["architect", "qa-engineer"]);
    assert.deepEqual(reviewersFor(off, pr(), ["README.md"], true), []);
  });
});

describe("verdicts", () => {
  it("reads the reviewer's verdict from its structured output, and nothing else", () => {
    assert.equal(parseVerdict('{"verdict":"approved"}'), "approved");
    assert.equal(parseVerdict('{"verdict":"changes requested"}'), "changes requested");
    assert.equal(parseVerdict('{"verdict":"asking owner"}'), "asking owner");
    assert.equal(parseVerdict('{"verdict":"lgtm"}'), undefined);
    assert.equal(parseVerdict(""), undefined);
    assert.equal(parseVerdict(undefined), undefined);
  });
});

describe("skippedByOwner", () => {
  const e = (kind: "labeled" | "unlabeled", actor: string, label = "review: skip"): TimelineEvent => ({
    kind,
    label,
    actor,
    at: "t",
  });

  it("honors review: skip only when the owner added it last", () => {
    assert.equal(skippedByOwner([e("labeled", OWNER)], OWNER), true);
    assert.equal(skippedByOwner([e("labeled", "claude[bot]")], OWNER), false);
    assert.equal(skippedByOwner([e("labeled", OWNER), e("unlabeled", OWNER)], OWNER), false);
    assert.equal(skippedByOwner([e("labeled", OWNER), e("unlabeled", "x"), e("labeled", "claude[bot]")], OWNER), false);
    assert.equal(skippedByOwner([e("labeled", OWNER, "review: qa approved")], OWNER), false);
  });
});

describe("reviewRounds", () => {
  const e = (kind: "labeled" | "unlabeled", label: string, actor = "claude[bot]"): TimelineEvent => ({
    kind,
    label,
    actor,
    at: "t",
  });

  it("counts each changes request by a reviewer since the owner last stepped in", () => {
    const changes = e("labeled", "review: changes requested");
    assert.equal(reviewRounds([changes, changes], TRUST), 2);
    assert.equal(reviewRounds([changes, e("unlabeled", "review: asking owner", OWNER), changes], TRUST), 1);
    assert.equal(reviewRounds([changes, changes, e("labeled", "review: changes requested", ENGINE)], TRUST), 0);
    assert.equal(
      reviewRounds([changes, e("labeled", "review: qa approved"), e("unlabeled", "review: changes requested")], TRUST),
      1,
    );
  });
});

describe("ReviewRounds", () => {
  it("lets feedback through below the limit", async () => {
    const github = new FakeGitHub()
      .addPr({ number: 9 })
      .record(9, { kind: "labeled", label: "review: changes requested" });
    const { context } = await engineFor("backend", github);
    assert.equal(await new ReviewRounds(context).allowed(9, false), true);
  });

  const atLimit = () => {
    const github = new FakeGitHub().addPr({ number: 9 });
    for (let round = 0; round < 3; round++)
      github.record(9, { kind: "labeled", label: "review: changes requested", actor: "claude[bot]" });
    return github;
  };

  it("stops at the limit and asks the owner", async () => {
    const github = atLimit();
    const { context } = await engineFor("backend", github);
    assert.equal(await new ReviewRounds(context).allowed(9, false), false);
    assert.deepEqual(github.labelsOf(9), ["review: asking owner"]);
    assert.match(
      github.commentsOn(9)[0]!,
      /^\*\*\[Automation\] Needs human:\*\* This PR reached the review round limit \(3 of 3\)/,
    );
    const choices = [...github.commentsOn(9)[0]!.matchAll(/^- \*\*(.+):\*\* .+\.$/gm)].map((match) => match[1]);
    assert.deepEqual(choices, ["Rule on it", "Send everything back", "Merge it as it is"]);
  });

  it("says at the limit who still has to approve an agent's PR, only where that review is on (#10)", async () => {
    const { catalog, config } = await teamFor("backend");
    const commentFor = async (on: boolean) => {
      const github = atLimit();
      const team = new Team(catalog, { ...config, reviews: { "security-engineer": on } });
      await new ReviewRounds((await engineFor(team, github)).context).allowed(9, false);
      return github.commentsOn(9)[0]!;
    };
    assert.match(await commentFor(true), /On an agent's PR, the security engineer still has to approve\./);
    assert.doesNotMatch(await commentFor(false), /security/);
  });

  it("records the owner's GitHub review as the label, which resets the count", async () => {
    const github = new FakeGitHub().addPr({ number: 9, labels: ["review: asking owner", "review: changes requested"] });
    const { context, io } = await engineFor("backend", github);
    assert.equal(await new ReviewRounds(context).allowed(9, true), true);
    assert.deepEqual(github.labelsOf(9), ["review: changes requested"]);
    assert.equal(reviewRounds(github.eventsOf(9), TRUST), 0);
    assert.match(io.lines[0]!, /the limit doesn't apply/);
  });
});

describe("ProtectedPaths", async () => {
  const team = await teamFor("backend");
  const check = (github: FakeGitHub, role: string, patterns = team.protectedPaths) =>
    new ProtectedPaths(github.pulls, OWNER, patterns).check(9, team.role(role));

  it("allows a PR that changes no protected path", async () =>
    assert.equal((await check(new FakeGitHub().addPr({ number: 9, files: ["src/a.ts"] }), "developer")).allowed, true));

  it("lets reviewers, never the builder, work on the owner's platform PR", async () => {
    const github = new FakeGitHub().addPr({
      number: 9,
      author: OWNER,
      labels: ["area: platform"],
      files: [".github/x.yml"],
    });
    assert.deepEqual(await check(github, "architect"), {
      allowed: true,
      reason: "Platform PR from the owner: the architect may review it.",
    });
    assert.equal((await check(github, "developer")).allowed, false);
  });

  it("stops everyone on an agent's PR or an unlabeled owner PR that changes .github/ or .claude/", async () => {
    const agent = new FakeGitHub().addPr({ number: 9, labels: ["area: platform"], files: ["a", ".claude/x"] });
    assert.match(
      (await check(agent, "qa-engineer")).reason,
      /changes protected paths \(\.claude\/x\), which only the platform engineer may change\. Skipping the QA engineer/,
    );
    const unlabeled = new FakeGitHub().addPr({ number: 9, author: OWNER, files: [".github/x"] });
    assert.equal((await check(unlabeled, "qa-engineer")).allowed, false);
  });

  it("protects the repo's own protected paths the same way", async () => {
    const github = new FakeGitHub().addPr({ number: 9, files: ["src/a.ts", "catalog/trust.yml"] });
    const patterns = [...team.protectedPaths, "catalog/trust.yml"];
    assert.equal((await check(github, "developer")).allowed, true);
    assert.match(
      (await check(github, "developer", patterns)).reason,
      /changes protected paths \(catalog\/trust\.yml\)/,
    );
  });
});
