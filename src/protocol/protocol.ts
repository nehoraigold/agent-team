// What the team leaves in GitHub beyond status labels (CONTRACT.md §5.8). Tools on both sides rely on it.

/** The calling repo's entry points that the engine starts by name (CONTRACT.md §5.1). */
export const ENTRY_POINTS = {
  pipeline: "agent-pipeline.yml",
  review: "agent-review.yml",
  fixConflicts: "agent-fix-conflicts.yml",
} as const;

/** agent-fix-conflicts.yml's run-name, which lets the engine tell which PR a run was for. */
export const fixConflictsTitle = (pr: number): string => `Agent fix conflicts: PR #${pr}`;

/** The coordinator's digest issue, which no stage works on. */
export const DIGEST_TITLE = "Agent team status";

/** The author name in comments that the engine writes. */
export const AUTOMATION = "Automation";

/** A comment header, such as **[Architect] Needs human:**. A comment that starts with "**[" is never an answer. */
export const header = (author: string, kind: string): string => `**[${author}] ${kind}:**`;

export const isHeaderComment = (body: string): boolean => body.startsWith("**[");

/** Whether a comment asks the owner something. Anyone can write one, so check its author before trusting it. */
export const isQuestion = (body: string): boolean => /^\*\*\[[^\]\n]+\] Needs human:\*\*/.test(body);

export const REVIEW = {
  changesRequested: "review: changes requested",
  askingOwner: "review: asking owner",
  skip: "review: skip",
  approved: (handle: string): string => `review: ${handle} approved`,
} as const;

/** What a reviewer ends with, as its structured output. Only "approved" passes its job. */
export const VERDICTS = ["approved", "changes requested", "asking owner"] as const;

/** The JSON schema for claude's --json-schema, which makes a reviewer end with one of the verdicts. */
export const VERDICT_SCHEMA = {
  type: "object",
  properties: { verdict: { enum: VERDICTS } },
  required: ["verdict"],
  additionalProperties: false,
};

export const AREA_PLATFORM = "area: platform";

export type GateKind = "signed off" | "signed off with changes" | "minor";
export const GATE_KINDS: readonly GateKind[] = ["signed off", "signed off with changes", "minor"];

export const gateLabel = (stageId: string, kind: GateKind): string => `gate: ${stageId.replaceAll("-", " ")} ${kind}`;

/** The developer's branch for an issue. */
export const isBranchFor = (branch: string, issue: number): boolean => branch.startsWith(`claude/${issue}-`);
