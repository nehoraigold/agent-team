import type { Io } from "./io.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The time the given number of days ago, as ISO 8601 to the second, for the oldest run a command considers. */
export function since(io: Io, days: number): string {
  return new Date(io.now().getTime() - days * DAY_MS).toISOString().replace(/\.\d+Z$/, "Z");
}
