import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ProtectedPaths } from "../../src/engine/protected-paths.ts";
import { ReviewRounds } from "../../src/engine/review-rounds.ts";
import { missingReviews, reviewRounds, reviewersFor, verdictOf } from "../../src/engine/reviews.ts";
import type { TimelineEvent } from "../../src/github/issues.ts";
import { FakeGitHub } from "../support/fake-github.ts";
import { ENGINE, OWNER, engineFor } from "../support/engine.ts";
import { teamFor } from "../support/team.ts";

const pr = (labels: string[] = [], draft = false) => ({
  number: 9,
  author: "claude[bot]",
  draft,
  fromFork: false,
  headRef: "b",
  headSha: "s",
  labels,
  mergeable: "MERGEABLE" as const,
  closes: [],
});

describe("reviewersFor", async () => {
  const app = await teamFor("app");
  const backend = await teamFor("backend");
  const ids = (roles: readonly { id: string }[]) => roles.map((role) => role.id);

  it("asks QA and the architect on every PR", () =>
    assert.deepEqual(ids(reviewersFor(app, pr(), ["README.md"])), ["architect", "qa-engineer"]));

  it("adds the designer when the PR changes a design path", () =>
    assert.deepEqual(ids(reviewersFor(app, pr(), ["test/x/goldens/a.png"])), ["designer", "architect", "qa-engineer"]));

  it("never asks the designer where design is off", () =>
    assert.deepEqual(ids(reviewersFor(backend, pr(), ["lib/ui/a"])), ["architect", "qa-engineer"]));

  it("asks nobody on a draft or with review: skip", () => {
    assert.deepEqual(reviewersFor(app, pr([], true), []), []);
    assert.deepEqual(reviewersFor(app, pr(["review: skip"]), []), []);
  });
});

describe("verdicts", async () => {
  const qa = (await teamFor("backend")).role("qa-engineer");

  it("reads the reviewer's verdict from the labels", () => {
    assert.equal(verdictOf(["review: qa approved"], qa), "approved");
    assert.equal(verdictOf(["review: changes requested"], qa), "changes requested");
    assert.equal(verdictOf(["review: architect approved"], qa), undefined);
  });

  it("lists what's missing before a PR can merge", async () => {
    const reviewers = [qa, (await teamFor("backend")).role("architect")];
    assert.match(missingReviews(["review: changes requested"], reviewers)!, /requested changes/);
    assert.equal(
      missingReviews(["review: qa approved"], reviewers),
      "These approvals are missing: review: architect approved.",
    );
    assert.equal(missingReviews(["review: qa approved", "review: architect approved"], reviewers), undefined);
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
    assert.equal(reviewRounds([changes, changes], ENGINE), 2);
    assert.equal(reviewRounds([changes, e("unlabeled", "review: asking owner", OWNER), changes], ENGINE), 1);
    assert.equal(reviewRounds([changes, changes, e("labeled", "review: changes requested", ENGINE)], ENGINE), 0);
    assert.equal(
      reviewRounds([changes, e("labeled", "review: qa approved"), e("unlabeled", "review: changes requested")], ENGINE),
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

  it("stops at the limit and asks the owner", async () => {
    const github = new FakeGitHub().addPr({ number: 9 });
    for (let round = 0; round < 3; round++)
      github.record(9, { kind: "labeled", label: "review: changes requested", actor: "claude[bot]" });
    const { context } = await engineFor("backend", github);
    assert.equal(await new ReviewRounds(context).allowed(9, false), false);
    assert.deepEqual(github.labelsOf(9), ["review: asking owner"]);
    assert.match(github.commentsOn(9)[0]!, /Review round limit reached \(3 of 3\)/);
  });

  it("records the owner's GitHub review as the label, which resets the count", async () => {
    const github = new FakeGitHub().addPr({ number: 9, labels: ["review: asking owner", "review: changes requested"] });
    const { context, io } = await engineFor("backend", github);
    assert.equal(await new ReviewRounds(context).allowed(9, true), true);
    assert.deepEqual(github.labelsOf(9), ["review: changes requested"]);
    assert.equal(reviewRounds(github.eventsOf(9), ENGINE), 0);
    assert.match(io.lines[0]!, /the limit doesn't apply/);
  });
});

describe("ProtectedPaths", async () => {
  const team = await teamFor("backend");
  const check = (github: FakeGitHub, role: string) => new ProtectedPaths(github.pulls, OWNER).check(9, team.role(role));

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
      /only the platform engineer may change\. Skipping the QA engineer/,
    );
    const unlabeled = new FakeGitHub().addPr({ number: 9, author: OWNER, files: [".github/x"] });
    assert.equal((await check(unlabeled, "qa-engineer")).allowed, false);
  });
});
