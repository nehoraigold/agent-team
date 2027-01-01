import type { Actor, Requirement } from "../../src/catalog/catalog.ts";
import { StatusVocabulary } from "../../src/status/status-vocabulary.ts";
import { TransitionPolicy } from "../../src/status/transition-policy.ts";
import { formatStatus, type Status } from "../../src/status/status.ts";
import type { Team } from "../../src/team/team.ts";

export const ACTORS: readonly Actor[] = ["engine", "agent", "resume", "owner", "platform"];

export interface Move {
  readonly from: string;
  readonly to: string;
  readonly actor: Actor;
  readonly allowed: boolean;
  /** What the move requires of this actor first, when it's allowed. */
  readonly requires: readonly Requirement[];
}

/** Every (current status or none) × (target status) × actor, with the policy's verdict. */
export function transitionSpace(team: Team): readonly Move[] {
  const vocabulary = new StatusVocabulary(team);
  const policy = new TransitionPolicy(team, team.catalog.transitions);
  const starts: (Status | undefined)[] = [undefined, ...vocabulary.all()];
  return starts.flatMap((current) =>
    vocabulary.all().flatMap((target) =>
      ACTORS.map((actor) => {
        const verdict = policy.check(current, target, actor);
        return {
          from: current ? formatStatus(current) : "none",
          to: formatStatus(target),
          actor,
          allowed: verdict.allowed,
          requires: verdict.allowed ? verdict.requires : [],
        };
      }),
    ),
  );
}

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
