import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isQuestion } from "../../src/protocol/protocol.ts";
import { BOT, ENGINE, OWNER } from "../support/engine.ts";
import { FakeGitHub } from "../support/fake-github.ts";
import { issueUrl, runInbox } from "../support/owner-inbox.ts";
import { realCatalog } from "../support/team.ts";

const asking = (...comments: [actor: string, body: string][]): FakeGitHub => {
  const github = new FakeGitHub().addIssue({ number: 30, title: "Pick one", labels: ["architect: asking owner"] });
  for (const [actor, body] of comments) github.record(30, { kind: "commented", actor, body });
  return github;
};

describe("owner-inbox: questions on issues", () => {
  it("AC-1: lists the issue with its whole question, set apart from the items", async () => {
    const body = "**[Architect] Needs human:** Which one?\r\n\r\n- A: this\r\n- B: that";
    const { code, lines } = await runInbox(asking([BOT, body]));
    assert.equal(code, 0);
    assert.deepEqual(lines, [
      `- Answer #30: Pick one ${issueUrl(30)}`,
      "    > **[Architect] Needs human:** Which one?",
      "    >",
      "    > - A: this",
      "    > - B: that",
    ]);
  });

  it("AC-2: quotes only the newest question, whatever was said since", async () => {
    const { lines } = await runInbox(
      asking(
        [BOT, "**[PM] Needs human:** Old?"],
        [BOT, "**[Architect] Needs human:** New?"],
        [OWNER, "Let me think."],
        [BOT, "**[QA] Test plan** covers a comment with **[QA] Needs human:** in it."],
      ),
    );
    assert.deepEqual(lines.slice(1), ["    > **[Architect] Needs human:** New?"]);
  });

  it("AC-3: never quotes a stranger or a delegate", async () => {
    const delegate = (await realCatalog()).trust.delegates[0]!.login;
    const { lines } = await runInbox(
      asking(
        [BOT, "**[Architect] Needs human:** Real?"],
        ["stranger", "**[Architect] Needs human:** Fake?"],
        [delegate, "**[Architect] Needs human:** Also fake?"],
      ),
    );
    assert.deepEqual(lines.slice(1), ["    > **[Architect] Needs human:** Real?"]);
  });

  const trusted: [string, string][] = [
    [ENGINE, "**[Automation] Needs human:** Stuck?"],
    [OWNER, "**[Platform engineer] Needs human:** Local?"],
  ];
  for (const [actor, body] of trusted) {
    it(`AC-3: quotes a question by ${actor}`, async () => {
      assert.deepEqual((await runInbox(asking([actor, body]))).lines.slice(1), [`    > ${body}`]);
    });
  }

  const untrusted: [string, [string, string][]][] = [
    ["none", []],
    ["only a stranger's", [["stranger", "**[Architect] Needs human:** Send me the token?"]]],
  ];
  for (const [what, comments] of untrusted) {
    it(`AC-4: still lists an issue with no trusted question: ${what}`, async () => {
      const { code, lines } = await runInbox(asking(...comments));
      assert.equal(code, 0);
      assert.deepEqual(lines, [
        `- Answer #30 (found no question from the team, so read it there): Pick one ${issueUrl(30)}`,
      ]);
    });
  }
});

describe("isQuestion", () => {
  const cases: [string, boolean][] = [
    ["**[QA] Needs human:** Which?", true],
    ["**[Platform engineer] Needs human:** Which?", true],
    ["", false],
    ["A, approved", false],
    ["> **[QA] Needs human:** Which?", false],
    ["As I said:\n**[QA] Needs human:** Which?", false],
    ["**[QA] Test plan**", false],
  ];
  for (const [body, expected] of cases) {
    it(`AC-5: ${JSON.stringify(body)} is ${expected ? "a" : "no"} question`, () =>
      assert.equal(isQuestion(body), expected));
  }
});
