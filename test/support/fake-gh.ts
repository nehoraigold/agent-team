import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { Label } from "../../src/labels/label.ts";
import { ROOT } from "./team.ts";

export interface FakeGhState {
  issues: Record<string, string[]>;
  labels: Label[];
  calls: { args: string[]; stdin?: string }[];
  dispatches?: unknown[];
  /** The answer for the one PR, as GraphQL gives it, and for its base branch's rules. */
  pullRequest?: object;
  branchRules?: object[];
  autoMerge?: boolean;
}

/** An environment where "gh" is test/support/fake-gh/gh, holding the given state. */
export async function fakeGhEnvironment(initial: Partial<FakeGhState> = {}) {
  const statePath = join(await mkdtemp(join(tmpdir(), "fake-gh-")), "state.json");
  await writeFile(statePath, JSON.stringify({ issues: {}, labels: [], calls: [], ...initial }));
  // Who is acting comes from the environment, so a test must not inherit its runner's: inside an agent's run,
  // AGENT_TEAM_ROLE is set, and would make set-status refuse the tests' moves.
  const { AGENT_TEAM_ROLE: _role, AGENT_TEAM_ACTOR: _actor, ...inherited } = process.env;
  const env: NodeJS.ProcessEnv = {
    ...inherited,
    PATH: `${join(ROOT, "test", "support", "fake-gh")}${delimiter}${process.env.PATH}`,
    FAKE_GH_STATE: statePath,
  };
  const state = async (): Promise<FakeGhState> => JSON.parse(await readFile(statePath, "utf8"));
  return { env, state };
}
