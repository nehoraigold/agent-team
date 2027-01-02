import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Role } from "../catalog/catalog.ts";
import type { RepoFiles } from "../config/repo-files.ts";
import type { Team } from "../team/team.ts";
import { teamYaml } from "./team-facts.ts";

/**
 * Gathers an agent's instructions from trusted places only (CONTRACT.md §5.6): the base role and WORKFLOW.md
 * from agent-team at the pinned commit, the role add-on and CLAUDE.md from the calling repo's default branch,
 * and team.yml, generated from the catalog and the repo's config.
 */
export class LoadInstructions {
  private readonly root: string;
  private readonly repo: RepoFiles;
  private readonly team: Team;

  constructor(root: string, repo: RepoFiles, team: Team) {
    this.root = root;
    this.repo = repo;
    this.team = team;
  }

  /** Writes the files into folder, in the order the agent reads them, and returns their names. */
  async run(role: Role, folder: string): Promise<readonly string[]> {
    const files: [string, string | undefined][] = [
      ["role.md", await readFile(join(this.root, "roles", `${role.id}.md`), "utf8")],
      ["role-addon.md", await this.repo.read(`.github/agent-team/roles/${role.id}.md`)],
      ["WORKFLOW.md", await readFile(join(this.root, "WORKFLOW.md"), "utf8")],
      ["team.yml", teamYaml(this.team, role)],
      ["CLAUDE.md", await this.repo.read("CLAUDE.md")],
    ];
    await mkdir(folder, { recursive: true });
    const written: string[] = [];
    for (const [name, text] of files) {
      if (text === undefined) continue;
      await writeFile(join(folder, name), text);
      written.push(name);
    }
    return written;
  }
}
