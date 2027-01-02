import type { Move } from "../../src/status/transition-space.ts";

export { transitionSpace, type Move } from "../../src/status/transition-space.ts";

/** The allowed moves as sorted, readable lines: "from → to  (actor, actor with reason and open dependency)". */
export function describeAllowed(moves: readonly Move[]): string {
  const byMove = new Map<string, string[]>();
  for (const move of moves.filter((candidate) => candidate.allowed && candidate.from !== candidate.to)) {
    const key = `${move.from} → ${move.to}`;
    const who = move.requires.length ? `${move.actor} with ${move.requires.join(" and ")}` : move.actor;
    byMove.set(key, [...(byMove.get(key) ?? []), who]);
  }
  return [...byMove].map(([key, actors]) => `${key}  (${actors.join(", ")})`).join("\n") + "\n";
}
