import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import type { RepoFiles } from "./repo-files.ts";
import type { ConfigSource } from "./team-config.ts";

export const CONFIG_PATH = ".github/agent-team/config.yml";

const MISSING = /does not exist in|exists on disk, but not in/;

/** The calling repo's files on origin's default branch, read with git, so a branch under review can't change them. */
export class DefaultBranchFiles implements RepoFiles {
  private readonly branch: string;
  private readonly cwd: string;

  constructor(branch: string, cwd: string) {
    this.branch = branch;
    this.cwd = cwd;
  }

  async read(path: string): Promise<string | undefined> {
    try {
      const { stdout } = await promisify(execFile)("git", ["show", `origin/${this.branch}:${path}`], { cwd: this.cwd });
      return stdout;
    } catch (error) {
      if (MISSING.test((error as { stderr: string }).stderr)) return undefined;
      throw error;
    }
  }
}

/** The default branch has no config, so the repo isn't set up yet. Any other failed read is a different error. */
export class MissingConfigError extends Error {
  readonly ref: string;

  constructor(ref: string) {
    super(`${ref} has no ${CONFIG_PATH}.`);
    this.ref = ref;
  }
}

/** Reads the config from the default branch, so a branch under review can't change it. */
export class DefaultBranchConfigSource implements ConfigSource {
  private readonly files: DefaultBranchFiles;
  private readonly branch: string;

  constructor(branch: string, cwd: string) {
    this.files = new DefaultBranchFiles(branch, cwd);
    this.branch = branch;
  }

  async read(): Promise<string> {
    const text = await this.files.read(CONFIG_PATH);
    if (text === undefined) throw new MissingConfigError(`origin/${this.branch}`);
    return text;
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
