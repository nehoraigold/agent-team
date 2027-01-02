import type { Actor } from "../catalog/actors.ts";
import type { Requirement, Stage, TransitionRule } from "../catalog/catalog.ts";
import type { Team } from "../team/team.ts";
import { matchFrom, matchTo, parsePattern, type StatusPattern } from "./status-pattern.ts";
import { formatStatus, type Status } from "./status.ts";

interface CompiledRule {
  readonly from: StatusPattern;
  readonly to: StatusPattern;
  readonly by: readonly string[];
  readonly requires: readonly Requirement[];
}

/** An allowed move lists what it requires first (catalog/transitions.yml). */
export type Verdict =
  | { readonly allowed: true; readonly requires: readonly Requirement[] }
  | { readonly allowed: false; readonly reason: string };

/** Decides whether an actor may move an issue from one status to another (catalog/transitions.yml). */
export class TransitionPolicy {
  private readonly team: Team;
  private readonly rules: readonly CompiledRule[];

  constructor(team: Team, rules: readonly TransitionRule[]) {
    this.team = team;
    this.rules = rules.map((rule) => ({
      from: parsePattern(rule.from),
      to: parsePattern(rule.to),
      by: rule.by,
      requires: rule.requires ?? [],
    }));
  }

  check(current: Status | undefined, target: Status, actor: Actor): Verdict {
    const shape = this.rules.filter((rule) => this.fits(rule, current, target));
    const allowing = shape.filter((rule) => rule.by.includes(actor) || rule.by.includes("any"));
    // Where several rules allow the move, the one that asks least applies.
    const easiest = allowing.sort((a, b) => a.requires.length - b.requires.length)[0];
    if (easiest) return { allowed: true, requires: easiest.requires };
    const from = current ? `"${formatStatus(current)}"` : "no status";
    const move = `from ${from} to "${formatStatus(target)}"`;
    if (shape.length === 0) return { allowed: false, reason: `No rule allows a move ${move}.` };
    const who = [...new Set(shape.flatMap((rule) => rule.by))].join(", ");
    return { allowed: false, reason: `Only ${who} may move an issue ${move}, not ${actor}.` };
  }

  private fits(rule: CompiledRule, current: Status | undefined, target: Status): boolean {
    const r = matchFrom(rule.from, current);
    if (r === undefined) return false;
    const stage = this.team.stageOf(r);
    if (isGatedPattern(rule.from) && (!stage || this.team.gateMode(stage) === "off")) return false;
    const any = this.team.stageRoles.map((role) => role.handle);
    const next = r === "" ? [] : this.team.nextHandles(r);
    return matchTo(rule.to, target, { r, next, any, gate: stage ? this.gatesBefore(stage) : [] });
  }

  private gatesBefore(stage: Stage): readonly string[] {
    const gated = this.team.stagesBefore(stage).filter((earlier) => this.team.gateMode(earlier) !== "off");
    return gated.map((earlier) => this.team.roleOf(earlier).handle);
  }
}

function isGatedPattern(pattern: StatusPattern): boolean {
  return pattern.kind === "role" && "variable" in pattern.role && pattern.role.variable === "gated";
}
