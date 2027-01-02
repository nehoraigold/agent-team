import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { AUTOMATION } from "../src/protocol/protocol.ts";
import { ROOT, realCatalog } from "./support/team.ts";

// catalog/comments.yml is the one list of comment headers (CONTRACT.md §5.8). Every header an agent is told to
// post, and every one the engine posts, must be on it, in one format, from a role allowed to post it.
const catalog = await realCatalog();
const PLACEHOLDER_AUTHORS = new Set(["Role", "<Role>", "<header>"]);
const PLACEHOLDER_KINDS = new Set(["<Kind>", "<kind>"]);

async function docs(): Promise<string[]> {
  const inFolder = async (folder: string, pick: (name: string) => string | undefined) =>
    (await readdir(join(ROOT, folder))).flatMap((name) => pick(name) ?? []).map((name) => join(folder, name));
  return [
    "WORKFLOW.md",
    "CONTRACT.md",
    ...(await inFolder("roles", (name) => (name.endsWith(".md") ? name : undefined))),
    ...(await inFolder(".github/agent-team/roles", (name) => (name.endsWith(".md") ? name : undefined))),
    ...(await inFolder(".claude/skills", (name) => `${name}/SKILL.md`)),
  ];
}

/** Whether the header's author may post this kind. A placeholder author may post any. */
function allowed(author: string, kind: string): boolean {
  const entry = catalog.comments.find((comment) => comment.kind === kind);
  if (!entry) return PLACEHOLDER_KINDS.has(kind);
  if (PLACEHOLDER_AUTHORS.has(author)) return true;
  if (author === AUTOMATION) return entry.by.includes("automation");
  const role = catalog.roles.find((candidate) => candidate.header === author);
  return role !== undefined && (entry.by.includes("any") || entry.by.includes(role.id));
}

describe("comment headers", async () => {
  for (const path of await docs())
    it(`in ${path} are all **[<header>] <kind>:**, with a kind its author may post`, async () => {
      const text = await readFile(join(ROOT, path), "utf8");
      for (const [whole, author, rest] of text.matchAll(/\*\*\[([^\]]+)\] ([^*]*)\*\*/g)) {
        assert.match(rest!, /:$/, `${whole}: the kind ends with a colon`);
        assert.ok(allowed(author!, rest!.slice(0, -1)), `${whole}: not a kind its author may post`);
      }
    });

  it("the engine posts are all kinds the automation may post", async () => {
    const sources = (await readdir(join(ROOT, "src"), { recursive: true })).filter((name) => name.endsWith(".ts"));
    const kinds = (await Promise.all(sources.map((name) => readFile(join(ROOT, "src", name), "utf8")))).flatMap(
      (text) => [...text.matchAll(/header\(AUTOMATION, "([^"]+)"\)/g)].map((match) => match[1]!),
    );
    assert.ok(kinds.length >= 3, kinds.join(", "));
    for (const kind of kinds) assert.ok(allowed(AUTOMATION, kind), kind);
  });
});
