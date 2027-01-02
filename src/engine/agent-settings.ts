import { fillPlaceholders } from "../catalog/placeholders.ts";
import { VERDICT_SCHEMA } from "../protocol/protocol.ts";
import type { Team } from "../team/team.ts";

/**
 * Minutes for the steps around the agent: checkouts, the calling repo's Setup action and the checks afterwards.
 * If the job's limit came first, GitHub would report a timed-out agent as cancelled, and Finish wouldn't count it.
 */
export const AROUND_AGENT_MINUTES = 30;

/** How _agent.yml runs one role. */
export interface AgentSettings {
  readonly model: string;
  readonly max_turns: number;
  /** Minutes the agent itself may run. */
  readonly timeout: number;
  /** Minutes the whole job may run: longer, so the agent's own limit ends it first unless setup used up the difference. */
  readonly job_timeout: number;
  readonly setup: boolean;
  /** For claude's --allowedTools: the catalog's tools, then the calling repo's config.tools. */
  readonly allowed_tools: string;
  /** The stage's task, when the agent works on a stage; otherwise the caller gives the task. */
  readonly task: string;
  /** More claude arguments. A reviewer gets --json-schema, so it must end with a verdict its job can read. */
  readonly extra_args: string;
}

export interface RunKind {
  /** A routine run with a task the owner typed, which gets the higher limits. */
  readonly oneOff?: boolean;
  /** The stage whose task the agent does. */
  readonly stageId?: string | undefined;
  /** The agent reviews a PR. */
  readonly review?: boolean;
}

export function agentSettings(team: Team, roleId: string, { oneOff, stageId, review }: RunKind = {}): AgentSettings {
  const role = team.ciRoles.find((candidate) => candidate.id === roleId);
  if (!role) throw new Error(`"${roleId}" isn't a role that runs in CI in this repo.`);
  const stage = stageId === undefined ? undefined : team.stageById(stageId);
  if (stageId !== undefined && stage?.roleId !== roleId)
    throw new Error(`"${stageId}" isn't the ${role.title}'s stage here.`);
  const limits = oneOff ? team.catalog.limits.oneOff : role;
  return {
    model: role.model,
    max_turns: limits.maxTurns,
    timeout: limits.timeout,
    job_timeout: limits.timeout + AROUND_AGENT_MINUTES,
    setup: role.setup,
    allowed_tools: [...team.catalog.tools, ...(team.config.tools ?? [])].join(","),
    task: stage?.task ?? "",
    extra_args: review ? `--json-schema '${JSON.stringify(VERDICT_SCHEMA)}'` : "",
  };
}

/** The role and task a routine run does. An empty task means the role's own routine. */
export function routineTask(
  team: Team,
  roleId: string,
  task: string,
): { role: string; task: string; one_off: boolean } {
  const role = team.ciRoles.find((candidate) => candidate.id === roleId && candidate.routine !== undefined);
  if (!role) throw new Error(`"${roleId}" has no routine in this repo.`);
  const missing = (placeholder: string) => new Error(`No value for ${placeholder} in the routine of "${roleId}".`);
  const routine = fillPlaceholders(role.routine!, { weekly_tech_debt: String(team.weeklyTechDebt) }, missing);
  return { role: role.id, task: task.trim() || routine, one_off: task.trim() !== "" };
}

/** Who fixes a conflicting PR: the builder, merging the default branch into its branch. */
export function fixConflictsPlan(team: Team, pr: number): { role: string; task: string } {
  const builder = team.ciRoles.find((role) => role.builds);
  if (!builder) throw new Error("No role in this repo builds, so nobody can fix conflicts.");
  return {
    role: builder.id,
    task: `Continue PR #${pr}: it conflicts with the default branch, or the owner answered a question on it. Resolve any conflict as your role file describes under "Merge conflicts", then apply the owner's answer and address any open review feedback.`,
  };
}
