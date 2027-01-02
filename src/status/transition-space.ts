import { ACTORS, type Actor } from "../catalog/actors.ts";
import type { Requirement } from "../catalog/catalog.ts";
import type { Team } from "../team/team.ts";
import { StatusVocabulary } from "./status-vocabulary.ts";
import { TransitionPolicy } from "./transition-policy.ts";
import { formatStatus, type Status } from "./status.ts";

/**
 * Whether a move starts from the role's own status, or from "none" for an issue it files. An agent may make
 * only these: set-status checks it, and team.yml lists only these.
 */
export const startsFromOwn = (handle: string, from: string): boolean =>
  from === "none" || from.startsWith(`${handle}: `);

export interface Move {
  /** A status label, or "none" for an issue with no status yet. */
  readonly from: string;
  readonly to: string;
  readonly actor: Actor;
  readonly allowed: boolean;
  /** What the move requires of this actor first, when it's allowed. */
  readonly requires: readonly Requirement[];
}

/**
 * Every (current status or none) × (target status) × actor in this repo, with the policy's verdict. The golden
 * transition files and each agent's team.yml are both made from it, so they can't disagree.
 */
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
