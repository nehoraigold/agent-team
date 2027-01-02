/** What every repo protects: only the platform engineer changes these (CONTRACT.md §7). */
export const ALWAYS_PROTECTED: readonly string[] = [".github/", ".claude/"];

/**
 * Whether a path matches a pattern from config design.paths. A pattern matches the path's start, so
 * "lib/ui/" covers everything under it. "*" matches within one folder, "**" across folders.
 */
export function matchesPattern(path: string, pattern: string): boolean {
  const source = pattern
    .split("**")
    .map((part) => part.split("*").map(escape).join("[^/]*"))
    .join(".*");
  return new RegExp(`^${source}`).test(path);
}

export const matchesAny = (paths: readonly string[], patterns: readonly string[]): boolean =>
  paths.some((path) => patterns.some((pattern) => matchesPattern(path, pattern)));

const escape = (text: string): string => text.replace(/[.+?^${}()|[\]\\]/g, "\\$&");

/** Whether an agent may never change this path, given the repo's protected patterns (Team.protectedPaths). */
export const isProtectedPath = (path: string, patterns: readonly string[]): boolean => matchesAny([path], patterns);
