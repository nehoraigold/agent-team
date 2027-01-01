import type { Actor } from "../../src/catalog/catalog.ts";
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
}

/** Every (current status or none) × (target status) × actor, with the policy's verdict. */
export function transitionSpace(team: Team): readonly Move[] {
  const vocabulary = new StatusVocabulary(team);
  const policy = new TransitionPolicy(team, team.catalog.transitions);
  const starts: (Status | undefined)[] = [undefined, ...vocabulary.all()];
  return starts.flatMap((current) =>
    vocabulary.all().flatMap((target) =>
      ACTORS.map((actor) => ({
        from: current ? formatStatus(current) : "none",
        to: formatStatus(target),
        actor,
        allowed: policy.check(current, target, actor).allowed,
      })),
    ),
  );
}

/** The allowed moves as sorted, readable lines: "from → to  (actor, actor)". */
export function describeAllowed(moves: readonly Move[]): string {
  const byMove = new Map<string, Actor[]>();
  for (const move of moves.filter((candidate) => candidate.allowed && candidate.from !== candidate.to)) {
    const key = `${move.from} → ${move.to}`;
    byMove.set(key, [...(byMove.get(key) ?? []), move.actor]);
  }
  return [...byMove].map(([key, actors]) => `${key}  (${actors.join(", ")})`).join("\n") + "\n";
}
