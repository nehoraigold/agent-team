import { readFile } from "node:fs/promises";

/** How the agent step ended: its outcome, and the result message claude-code-action wrote, if any. */
export interface RunOutcome {
  /** lost: the run ended before its Finish step could act, so the sweep finishes for it (ReleaseStuck). */
  readonly step: "success" | "failure" | "cancelled" | "skipped" | "lost";
  /** Whether claude-code-action got as far as starting Claude. */
  readonly started: boolean;
  readonly result?: { readonly subtype: string; readonly isError: boolean };
}

/** The agent step's outcome and outputs, as the Finish step gets them. */
export interface AgentStep {
  readonly outcome?: string;
  readonly conclusion?: string;
  readonly executionFile?: string;
}

/**
 * Why a run didn't finish. "failed" is outside the agent's control, such as a usage limit or an API error.
 * Only "stopped" counts toward the limit of unfinished runs.
 */
export type Unfinished =
  | { readonly kind: "not started" }
  | { readonly kind: "failed"; readonly reason: string }
  | { readonly kind: "stopped"; readonly reason: string };

/** A run that ended before its Finish step could act. No workflow step reports it. */
export const LOST: RunOutcome = { step: "lost", started: true };

/** Why a run that left its issue in "working" didn't finish. */
export function unfinishedReason({ step, started, result }: RunOutcome): Unfinished {
  if (step === "lost") return { kind: "stopped", reason: "its run ended without sending the issue back" };
  if (step === "cancelled") return { kind: "failed", reason: "the run was cancelled" };
  if (step === "skipped" || (step === "failure" && !started)) return { kind: "not started" };
  if (result?.subtype === "error_max_turns") return { kind: "stopped", reason: "it reached the turn limit" };
  if (step === "success") return { kind: "stopped", reason: "it ended without a handoff, a question or a PR" };
  if (!result) return { kind: "stopped", reason: "it stopped before it finished, usually at the time limit" };
  return { kind: "failed", reason: failureReason(result) };
}

function failureReason({ subtype, isError }: NonNullable<RunOutcome["result"]>): string {
  // Claude can flag an error on a "success" result, so the subtype alone would hide that anything went wrong.
  if (isError && subtype === "success")
    return "Claude reported an error. Read the run log for the cause, and check that CLAUDE_CODE_OAUTH_TOKEN is valid";
  return `it failed (${subtype})`;
}

/** Reads how the agent step ended from its outputs and the execution file claude-code-action wrote, if any. */
export async function readRunOutcome(step: AgentStep): Promise<RunOutcome> {
  const messages = await readMessages(step.executionFile);
  return {
    step: stepOutcome(step.outcome),
    // A timeout writes no execution file, but the action still sets its conclusion. A setup failure leaves neither.
    started: Boolean(step.conclusion) || messages.length > 0,
    result: lastResult(messages),
  };
}

type Message = { readonly type?: string; readonly subtype?: string; readonly is_error?: boolean } | null;

/** The execution file's messages: none if it's missing, unreadable or not a list. */
async function readMessages(path: string | undefined): Promise<readonly Message[]> {
  if (!path) return [];
  try {
    const messages: unknown = JSON.parse(await readFile(path, "utf8"));
    return Array.isArray(messages) ? messages : [];
  } catch {
    return [];
  }
}

function lastResult(messages: readonly Message[]): RunOutcome["result"] {
  const result = messages.findLast((message) => message?.type === "result");
  return result ? { subtype: String(result.subtype), isError: result.is_error === true } : undefined;
}

const STEPS: readonly string[] = ["success", "failure", "cancelled", "skipped"];

export function stepOutcome(text: string | undefined): RunOutcome["step"] {
  return STEPS.includes(text ?? "") ? (text as RunOutcome["step"]) : "skipped";
}
