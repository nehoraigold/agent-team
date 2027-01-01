import { appendFileSync } from "node:fs";
import { ghApi } from "../github/gh-cli.ts";
import { ghGitHub } from "../github/gh-github.ts";
import type { GitHub } from "../github/github.ts";

/** What a command needs from the outside world. Tests pass fakes; the real process passes its own. */
export interface Io {
  readonly env: NodeJS.ProcessEnv;
  /** The calling repo's checkout. */
  readonly cwd: string;
  readonly github: GitHub;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
  /** Sets a step output, for the workflow's next steps and jobs. */
  readonly output: (key: string, value: string) => void;
  readonly wait: (ms: number) => Promise<void>;
  readonly now: () => Date;
}

export const defaultBranch = (env: NodeJS.ProcessEnv): string => env.DEFAULT_BRANCH || "main";

export function processIo(): Io {
  const env = process.env;
  return {
    env,
    cwd: process.cwd(),
    github: ghGitHub(ghApi(env), defaultBranch(env)),
    out: (line) => console.log(line),
    err: (line) => console.error(line),
    output: (key, value) => writeOutput(env.GITHUB_OUTPUT, key, value),
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => new Date(),
  };
}

/** Appends key=value to $GITHUB_OUTPUT, or prints it when run outside Actions. */
export function writeOutput(file: string | undefined, key: string, value: string): void {
  if (value.includes("\n")) throw new Error(`The output ${key} must be one line.`);
  if (file) appendFileSync(file, `${key}=${value}\n`);
  else console.log(`${key}=${value}`);
}

/** Runs a command and turns any failure into a message and exit code 1. */
export async function exitCodeOf(io: Io, command: () => Promise<void | number>): Promise<number> {
  try {
    return (await command()) ?? 0;
  } catch (error) {
    io.err((error as Error).message);
    return 1;
  }
}
