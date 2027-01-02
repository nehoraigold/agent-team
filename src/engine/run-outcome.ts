import { readFile } from "node:fs/promises";

/** How the agent step ended: its outcome, and the result message claude-code-action wrote, if any. */
export interface RunOutcome {
  /** lost: the run ended before its Finish step could act, so the sweep finishes for it (ReleaseStuck). */
  readonly step: "success" | "failure" | "cancelled" | "skipped" | "lost";
  readonly result?: { readonly subtype: string; readonly isError: boolean };
}

export interface Unfinished {
  /** Whether it counts toward the limit of unfinished runs. A usage limit or an API error doesn't. */
  readonly counts: boolean;
  readonly reason: string;
}

/** A run that ended before its Finish step could act. No workflow step reports it. */
export const LOST: RunOutcome = { step: "lost" };

/** Why a run that left its issue in "working" didn't finish. */
export function unfinishedReason(outcome: RunOutcome): Unfinished {
  if (outcome.step === "lost") return { counts: true, reason: "its run ended without sending the issue back" };
  if (outcome.step === "cancelled" || outcome.step === "skipped")
    return { counts: false, reason: "the run was cancelled" };
  if (outcome.result?.subtype === "error_max_turns") return { counts: true, reason: "it reached the turn limit" };
  if (outcome.step === "success") return { counts: true, reason: "it ended without a handoff, a question or a PR" };
  if (!outcome.result) return { counts: true, reason: "it stopped before it finished, usually at the time limit" };
  return { counts: false, reason: failureReason(outcome.result) };
}

function failureReason({ subtype, isError }: NonNullable<RunOutcome["result"]>): string {
  // Claude can flag an error on a "success" result, so the subtype alone would hide that anything went wrong.
  if (isError && subtype === "success")
    return "Claude reported an error. Read the run log for the cause, and check that CLAUDE_CODE_OAUTH_TOKEN is valid";
  return `it failed (${subtype})`;
}

/** The last result message in claude-code-action's execution file, or undefined if there is none. */
export async function readRunResult(path: string | undefined): Promise<RunOutcome["result"]> {
  if (!path) return undefined;
  try {
    const messages = JSON.parse(await readFile(path, "utf8")) as {
      type?: string;
      subtype?: string;
      is_error?: boolean;
    }[];
    const result = messages.findLast((message) => message.type === "result");
    return result && { subtype: String(result.subtype), isError: result.is_error === true };
  } catch {
    return undefined;
  }
}

const STEPS: readonly string[] = ["success", "failure", "cancelled", "skipped"];

export function stepOutcome(text: string | undefined): RunOutcome["step"] {
  return STEPS.includes(text ?? "") ? (text as RunOutcome["step"]) : "skipped";
}
