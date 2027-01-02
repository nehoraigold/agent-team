import { contextFor } from "../../src/cli/context.ts";
import type { Team } from "../../src/team/team.ts";
import { FakeGitHub } from "./fake-github.ts";
import { fakeIo } from "./fakes.ts";
import { teamFor, type ConfigName } from "./team.ts";

export const OWNER = "owner";
export const BOT = "claude[bot]";
export const ENGINE = "github-actions[bot]";

/** The engine for a team, or for a repo like one of the fixtures, against an in-memory GitHub, with the owner named "owner". */
export async function engineFor(repo: ConfigName | Team, github = new FakeGitHub(), env: NodeJS.ProcessEnv = {}) {
  const team = typeof repo === "string" ? await teamFor(repo) : repo;
  const io = fakeIo({ GITHUB_REPOSITORY_OWNER: OWNER, ...env }, github);
  return { team, github, io, context: contextFor(team, io) };
}
