import { execFile } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { ReviewCase, Snapshots } from "./replay.ts";

const run = promisify(execFile);
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

/** Snapshots from a clone of this repo. Fetches a PR's commits if the clone doesn't have them. */
export class GitSnapshots implements Snapshots {
  private readonly clone: string;

  constructor(clone: string) {
    this.clone = clone;
  }

  async write({ pr, head }: ReviewCase, folder: string): Promise<void> {
    if (!(await this.has(head))) await this.git("fetch", "--quiet", "origin", `refs/pull/${pr}/head`);
    await writeFile(join(folder, "change.diff"), await this.git("diff", `origin/main...${head}`));
    await mkdir(join(folder, "repo"));
    const archive = join(folder, "repo.tar");
    await this.git("archive", "--output", archive, head);
    await run("tar", ["-xf", archive, "-C", join(folder, "repo")]);
    await rm(archive);
  }

  private async has(commit: string): Promise<boolean> {
    try {
      await this.git("cat-file", "-e", `${commit}^{commit}`);
      return true;
    } catch {
      return false;
    }
  }

  private async git(...args: string[]): Promise<string> {
    return (await run("git", args, { cwd: this.clone, maxBuffer: MAX_OUTPUT_BYTES })).stdout;
  }
}
