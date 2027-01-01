import { ghApi, type GhApi } from "../github/gh-cli.ts";

/** What a command needs from the outside world. Tests pass fakes; the real process passes its own. */
export interface Io {
  readonly env: NodeJS.ProcessEnv;
  /** The calling repo's checkout. */
  readonly cwd: string;
  readonly gh: GhApi;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

export function processIo(): Io {
  return {
    env: process.env,
    cwd: process.cwd(),
    gh: ghApi(process.env),
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  };
}

/** Runs a command and turns any failure into a message and exit code 1. */
export async function exitCodeOf(io: Io, command: () => Promise<void>): Promise<number> {
  try {
    await command();
    return 0;
  } catch (error) {
    io.err((error as Error).message);
    return 1;
  }
}
