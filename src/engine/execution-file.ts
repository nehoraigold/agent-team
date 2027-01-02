import { readFile } from "node:fs/promises";

/** A message in the file claude-code-action writes: only the fields the engine reads, and none is guaranteed. */
export interface ExecutionMessage {
  readonly type?: string;
  readonly subtype?: string;
  readonly is_error?: boolean;
  readonly model?: string;
  readonly num_turns?: number;
  readonly total_cost_usd?: number;
  readonly permission_denials?: readonly { readonly tool_name?: string; readonly tool_input?: { command?: unknown } }[];
}

/** The run's messages: none if the file is missing, unreadable or not a list. */
export async function readExecution(path: string | undefined): Promise<readonly ExecutionMessage[]> {
  if (!path) return [];
  try {
    const messages: unknown = JSON.parse(await readFile(path, "utf8"));
    return Array.isArray(messages) ? messages.filter((message) => message !== null) : [];
  } catch {
    return [];
  }
}

export const resultOf = (messages: readonly ExecutionMessage[]): ExecutionMessage | undefined =>
  messages.findLast((message) => message.type === "result");
