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
}

/** An environment where "gh" is test/support/fake-gh/gh, holding the given state. */
export async function fakeGhEnvironment(initial: Partial<FakeGhState> = {}) {
  const statePath = join(await mkdtemp(join(tmpdir(), "fake-gh-")), "state.json");
  await writeFile(statePath, JSON.stringify({ issues: {}, labels: [], calls: [], ...initial }));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${join(ROOT, "test", "support", "fake-gh")}${delimiter}${process.env.PATH}`,
    FAKE_GH_STATE: statePath,
  };
  const state = async (): Promise<FakeGhState> => JSON.parse(await readFile(statePath, "utf8"));
  return { env, state };
}
