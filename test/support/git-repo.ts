import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONFIG_PATH } from "../../src/config/config-sources.ts";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, stdio: "pipe" });

/**
 * A clone whose origin/main holds one config, and whose checkout a branch has changed to another.
 * Reading the checkout instead of origin/main would be the bug these tests exist to catch.
 */
export async function repoWithTamperedCheckout(
  onMain = "version: 1 # from main\n",
  inCheckout = "version: 1 # changed by a branch\n",
): Promise<string> {
  const origin = await mkdtemp(join(tmpdir(), "origin-"));
  git(origin, "init", "-q", "-b", "main");
  await mkdir(join(origin, ".github/agent-team"), { recursive: true });
  await writeFile(join(origin, CONFIG_PATH), onMain);
  git(origin, "add", ".");
  git(origin, "commit", "-qm", "config");
  const clone = await mkdtemp(join(tmpdir(), "clone-"));
  git(clone, "clone", "-q", origin, ".");
  await writeFile(join(clone, CONFIG_PATH), inCheckout);
  return clone;
}
