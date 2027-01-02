import type { StatusDiagram } from "./status-diagrams.ts";
import type { Actor } from "./actors.ts";

export interface Role {
  readonly id: string;
  readonly handle: string;
  /** How the role's comments start: **[<header>] <Kind>:** */
  readonly header: string;
  readonly title: string;
  /** Whether it reviews PRs: all of them, or only those that change the calling repo's design.paths. */
  readonly reviews?: "always" | "design-paths";
  /** Reviews an agent's PR even when the owner adds "review: skip". */
  readonly unskippable: boolean;
  /** Writes the code and opens the PR. */
  readonly builds: boolean;
  readonly routine?: string;
  /** Runs on the owner's machine through /platform, never in CI. */
  readonly local: boolean;
  readonly model: string;
  readonly maxTurns: number;
  /** Minutes the agent may run. Under an hour, when claude-code-action's GitHub token expires. */
  readonly timeout: number;
  /** Whether the engine runs the calling repo's Setup action before the agent. */
  readonly setup: boolean;
}

export type WipGroup = "planning" | "developer";

export interface Stage {
  readonly id: string;
  readonly roleId: string;
  readonly doing: string;
  readonly task: string;
  readonly next: readonly string[];
  readonly optional: boolean;
  readonly gate?: "always" | "config";
  readonly wip?: WipGroup;
  /** What the pipeline diagram says on the arrow to a next stage, by that stage's id. */
  readonly arrows: Readonly<Record<string, string>>;
  /** Takes an issue even while its dependencies are open, so its role has no backlog. */
  readonly ignoresDependencies: boolean;
}

/** What a move needs before set-status makes it: a reason it posts, or an open issue the issue depends on. */
export type Requirement = "reason" | "open dependency";

export interface TransitionRule {
  readonly from: string;
  readonly to: string;
  readonly by: readonly (Actor | "any")[];
  readonly requires?: readonly Requirement[];
  /** The diagrams in WORKFLOW.md that show the move, and what its arrow says there. */
  readonly draw?: readonly StatusDiagram[];
  readonly text?: string;
  /** Why a move is in no diagram. */
  readonly undrawn?: string;
}

export interface LabelStyle {
  readonly color: string;
  readonly description: string;
}

export interface ValueGroup {
  readonly color: string;
  readonly values: Readonly<Record<string, string>>;
}

export interface LabelStyles {
  readonly statuses: Readonly<Record<string, LabelStyle>>;
  readonly fixedStatuses: Readonly<Record<string, LabelStyle>>;
  readonly priorities: Readonly<Record<string, LabelStyle>>;
  readonly types: { readonly values: Readonly<Record<string, LabelStyle>> };
  readonly areas: ValueGroup;
  readonly gates: ValueGroup;
  readonly reviews: ValueGroup & { readonly approved: string };
}

/** One kind of comment (catalog/comments.yml). by holds role ids, "any" or "automation". */
export interface CommentKind {
  readonly kind: string;
  readonly by: readonly string[];
  readonly when: string;
}

/** catalog/limits.yml. */
export interface Limits {
  readonly openAgentPrs: number;
  readonly developer: number;
  readonly planning: number;
  readonly reviewRounds: number;
  readonly unfinishedRuns: number;
  readonly retries: number;
  readonly retryLookbackDays: number;
  /** The default for a repo's limits.weekly-tech-debt. */
  readonly weeklyTechDebt: number;
  readonly oneOff: { readonly maxTurns: number; readonly timeout: number };
}

/** catalog/trust.yml. */
export interface Trust {
  readonly bot: string;
  readonly engine: string;
  readonly delegates: readonly { readonly login: string; readonly id: number }[];
}

/** Everything agent-team defines about the team, independent of any calling repo. */
export interface Catalog {
  readonly roles: readonly Role[];
  readonly stages: readonly Stage[];
  readonly transitions: readonly TransitionRule[];
  readonly comments: readonly CommentKind[];
  readonly labels: LabelStyles;
  readonly limits: Limits;
  readonly trust: Trust;
  /** catalog/tools.yml: every CI agent's tools, before the calling repo's config.tools. */
  readonly tools: readonly string[];
}
