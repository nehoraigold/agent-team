import { contextFor } from "../../src/cli/context.ts";
import { FakeGitHub } from "./fake-github.ts";
import { fakeIo } from "./fakes.ts";
import { teamFor, type ConfigName } from "./team.ts";

export const OWNER = "owner";
export const BOT = "claude[bot]";
export const ENGINE = "github-actions[bot]";

/** The engine for a repo like one of the fixtures, against an in-memory GitHub, with the owner named "owner". */
export async function engineFor(name: ConfigName, github = new FakeGitHub(), env: NodeJS.ProcessEnv = {}) {
  const team = await teamFor(name);
  const io = fakeIo({ GITHUB_REPOSITORY_OWNER: OWNER, ...env }, github);
  return { team, github, io, context: contextFor(team, io) };
}
