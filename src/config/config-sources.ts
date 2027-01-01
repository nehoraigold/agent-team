import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import type { ConfigSource } from "./team-config.ts";

export const CONFIG_PATH = ".github/agent-team/config.yml";

/** Reads the config from the default branch, so a branch under review can't change it. */
export class DefaultBranchConfigSource implements ConfigSource {
  private readonly branch: string;
  private readonly cwd: string;

  constructor(branch: string, cwd: string) {
    this.branch = branch;
    this.cwd = cwd;
  }

  async read(): Promise<string> {
    const show = ["show", `origin/${this.branch}:${CONFIG_PATH}`];
    const { stdout } = await promisify(execFile)("git", show, { cwd: this.cwd });
    return stdout;
  }
}

/** Reads the config from a file: for local runs and tests. */
export class FileConfigSource implements ConfigSource {
  private readonly path: string;

  constructor(path: string) {
    this.path = path;
  }

  read(): Promise<string> {
    return readFile(this.path, "utf8");
  }
}
