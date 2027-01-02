import type { GhApi } from "../../src/github/gh-cli.ts";
import type { GitHub, IssueLabels, RepoLabels } from "../../src/github/github.ts";
import { ghGitHub } from "../../src/github/gh-github.ts";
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

/** An Io that captures output instead of printing it. A GhApi is wrapped in the real adapters. */
export function fakeIo(
  env: NodeJS.ProcessEnv,
  github: GitHub | GhApi = fakeGh(),
  cwd = "/nonexistent",
): Io & { lines: string[]; errors: string[]; outputs: Record<string, string>; waits: number[]; summaries: string[] } {
  const lines: string[] = [];
  const errors: string[] = [];
  const outputs: Record<string, string> = {};
  const waits: number[] = [];
  const summaries: string[] = [];
  return {
    env,
    cwd,
    github: typeof github === "function" ? ghGitHub(github, "main") : github,
    out: (line) => lines.push(line),
    err: (line) => errors.push(line),
    output: (key, value) => void (outputs[key] = value),
    summary: (markdown) => void summaries.push(markdown),
    wait: async (ms) => void waits.push(ms),
    now: () => new Date("2026-03-01T12:00:00Z"),
    lines,
    errors,
    outputs,
    waits,
    summaries,
  };
}
