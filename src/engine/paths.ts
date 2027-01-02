// A whole "**/" in a pattern. In "a**/b" the "**" is only part of a folder's name, so it isn't one.
const ANY_FOLDERS = /(?<=^|\/)\*\*\//;

/**
 * Whether a path matches a pattern from config design.paths or protected-paths. A pattern matches the path's
 * start, so "lib/ui/" covers everything under it. CONTRACT.md §5.3 says what "*" and "**" match.
 */
export function matchesPattern(path: string, pattern: string): boolean {
  const source = pattern.split(ANY_FOLDERS).map(toSource).join("(?:[^/]+/)*");
  return new RegExp(`^${source}`).test(path);
}

const toSource = (pattern: string): string =>
  pattern
    .split("**")
    .map((part) => part.split("*").map(escape).join("[^/]*"))
    .join(".*");

export const matchesAny = (paths: readonly string[], patterns: readonly string[]): boolean =>
  paths.some((path) => patterns.some((pattern) => matchesPattern(path, pattern)));

const escape = (text: string): string => text.replace(/[.+?^${}()|[\]\\]/g, "\\$&");

/** Whether an agent may never change this path, given the repo's protected patterns (Team.protectedPaths). */
export const isProtectedPath = (path: string, patterns: readonly string[]): boolean => matchesAny([path], patterns);
