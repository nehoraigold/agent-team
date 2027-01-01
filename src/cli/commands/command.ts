import type { Io } from "../io.ts";

/** One engine command: bin/engine <name> <args>. Returns the exit code, or nothing for 0. */
export type Command = (args: readonly string[], io: Io) => Promise<number | void>;

/** The arguments, or a usage error if their number is wrong. */
export function expectArgs(args: readonly string[], names: readonly string[], command: string): string[] {
  if (args.length !== names.length)
    throw new Error(`Usage: engine ${[command, ...names.map((n) => `<${n}>`)].join(" ")}`);
  return [...args];
}
