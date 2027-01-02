import { resultOf, type ExecutionMessage } from "./execution-file.ts";

/** What the workflow knows about an agent's run, before its execution file adds the rest. */
export interface RunFacts {
  readonly role: string;
  /** The model the engine asked for. */
  readonly model: string;
  /** The agent-team commit the run used. */
  readonly pin: string;
  /** The agent step's outcome, as GitHub reports it. */
  readonly step: string;
}

/** The run's record for its job summary, as Markdown. Summaries of a public repo are public. */
export function runSummary(facts: RunFacts, messages: readonly ExecutionMessage[]): string {
  const result = resultOf(messages);
  const error = result?.is_error ? ", Claude reported an error" : "";
  const ending = result ? `${facts.step} (${plain(result.subtype)}${error})` : facts.step;
  const rows = [
    ["Role", facts.role],
    ["Model", plain(messages.find((message) => message.subtype === "init")?.model ?? facts.model)],
    ["agent-team", facts.pin],
    ["Outcome", ending],
    ["Turns", result?.num_turns ?? "unknown"],
    ["Cost", result?.total_cost_usd == null ? "unknown" : `$${result.total_cost_usd.toFixed(2)} (estimate)`],
    ["Denied tool calls", result?.permission_denials?.length ?? "unknown"],
  ];
  const table = ["| Agent run | |", "|---|---|", ...rows.map(([name, value]) => `| ${name} | ${value} |`)];
  const note = result ? [] : ["", "The run left no result to read, as after a timeout or a failed start."];
  return [...table, ...note, ...denials(result), ""].join("\n");
}

/** Each denied tool once, with how often, the most frequent first. */
function denials(result: ExecutionMessage | undefined): string[] {
  const counts = new Map<string, number>();
  for (const denial of result?.permission_denials ?? []) {
    const tool = describe(plain(denial?.tool_name), denial?.tool_input?.command);
    counts.set(tool, (counts.get(tool) ?? 0) + 1);
  }
  const lines = [...counts].sort((a, b) => b[1] - a[1]).map(([tool, count]) => `- ${count} × \`${tool}\``);
  return lines.length === 0 ? [] : ["", "Denied:", "", ...lines];
}

/** At most a command's first two words, because the rest could hold anything, a secret included. */
function describe(tool: string, command: unknown): string {
  if (typeof command !== "string") return tool;
  return `${tool}: ${command.trim().split(/\s+/, 2).map(plain).join(" ")}`;
}

/** A plain name or path as it is. Anything else, such as TOKEN=…, a quoted string or Markdown, is hidden. */
const plain = (word: string | undefined): string => (/^[\w./:-]{1,60}$/.test(word ?? "") ? word! : "…");
