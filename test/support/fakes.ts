import type { GhApi } from "../../src/github/gh-cli.ts";
import type { IssueLabels, RepoLabels } from "../../src/github/github.ts";
import type { Label } from "../../src/labels/label.ts";
import type { Io } from "../../src/cli/io.ts";

/** Issues held in memory. Records every replace, so tests can assert how many requests a change took. */
export class FakeIssueLabels implements IssueLabels {
  readonly issues = new Map<number, string[]>();
  readonly replaced: { issue: number; labels: readonly string[] }[] = [];

  constructor(issues: Record<number, string[]> = {}) {
    for (const [number, labels] of Object.entries(issues)) this.issues.set(Number(number), labels);
  }

  async list(issue: number): Promise<readonly string[]> {
    return this.issues.get(issue) ?? [];
  }

  async replace(issue: number, labels: readonly string[]): Promise<void> {
    this.replaced.push({ issue, labels });
    this.issues.set(issue, [...labels]);
  }
}

export class FakeRepoLabels implements RepoLabels {
  readonly labels: Label[];
  readonly calls: string[] = [];

  constructor(labels: Label[] = []) {
    this.labels = labels;
  }

  async list(): Promise<readonly Label[]> {
    return this.labels;
  }

  async create(label: Label): Promise<void> {
    this.calls.push(`create ${label.name}`);
  }

  async update(existingName: string, label: Label): Promise<void> {
    this.calls.push(`update ${existingName} -> ${label.name}`);
  }
}

export interface GhCall {
  readonly args: readonly string[];
  readonly input?: string;
}

/** A GhApi that answers from a function and records its calls. */
export function fakeGh(answer: (args: readonly string[]) => string = () => ""): GhApi & { calls: GhCall[] } {
  const calls: GhCall[] = [];
  const gh = async (args: readonly string[], input?: string) => {
    calls.push(input === undefined ? { args } : { args, input });
    return answer(args);
  };
  return Object.assign(gh, { calls });
}

/** An Io that captures output instead of printing it. */
export function fakeIo(
  env: NodeJS.ProcessEnv,
  gh: GhApi = fakeGh(),
  cwd = "/nonexistent",
): Io & { lines: string[]; errors: string[] } {
  const lines: string[] = [];
  const errors: string[] = [];
  return { env, cwd, gh, out: (line) => lines.push(line), err: (line) => errors.push(line), lines, errors };
}
