import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../../src/cli/engine.ts";
import { FakeGitHub } from "./fake-github.ts";
import { fakeIo } from "./fakes.ts";
import { OWNER } from "./engine.ts";
import { FIXTURES, type ConfigName } from "./team.ts";

export interface EngineRun {
  github?: FakeGitHub;
  config?: ConfigName;
  event?: { name: string; payload: Record<string, unknown> };
  env?: NodeJS.ProcessEnv;
  cwd?: string;
}

/** Runs bin/engine's main as a workflow step would, against an in-memory GitHub. */
export async function runEngine(args: string[], run: EngineRun = {}) {
  const github = run.github ?? new FakeGitHub();
  const env: NodeJS.ProcessEnv = {
    AGENT_TEAM_CONFIG: join(FIXTURES, `${run.config ?? "backend"}.yml`),
    GITHUB_REPOSITORY_OWNER: OWNER,
    ...run.env,
  };
  if (run.event) {
    const path = join(await mkdtemp(join(tmpdir(), "event-")), "event.json");
    await writeFile(path, JSON.stringify(run.event.payload));
    Object.assign(env, { GITHUB_EVENT_NAME: run.event.name, GITHUB_EVENT_PATH: path });
  }
  const io = fakeIo(env, github, run.cwd);
  const code = await main(args, io);
  return { code, io, github };
}
