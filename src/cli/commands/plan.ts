import { CONFIG_PATH, MissingConfigError } from "../../config/config-sources.ts";
import { agentSettings, fixConflictsPlan, routineTask } from "../../engine/agent-settings.ts";
import { planPipeline } from "../../engine/pipeline-plan.ts";
import { reviewersFor } from "../../engine/reviews.ts";
import { REVIEW } from "../../protocol/protocol.ts";
import type { Team } from "../../team/team.ts";
import { loadTeam, positiveInt, requireEnv } from "../environment.ts";
import { readEvent } from "../context.ts";
import type { Io } from "../io.ts";
import { expectArgs, type Command } from "./command.ts";

/** What each public workflow runs for an event. commands: no agent, only engine commands that read the config. */
const PLANNERS: Readonly<Record<string, (team: Team, io: Io) => object | Promise<object>>> = {
  pipeline: async (team, io) =>
    planPipeline(team, await readEvent(io.env), requireEnv(io.env, "GITHUB_REPOSITORY_OWNER")),
  review: planReview,
  routine: (team, { env }) => routineTask(team, requireEnv(env, "ROUTINE_ROLE"), env.ROUTINE_TASK ?? ""),
  "fix-conflicts": (team, { env }) => fixConflictsPlan(team, positiveInt(env.PR, "PR")),
  commands: () => ({ commands: true }),
};

/**
 * engine plan <kind>: what a public workflow runs for this event, as the output plan. {} starts nothing: every later
 * job runs only if the plan asks for it. "none" needs no config, for agent-team's own CI, which only checks the pin.
 */
export const plan: Command = async (args, io) => {
  const [kind] = expectArgs(args, [[...Object.keys(PLANNERS), "none"].join("|")], "plan");
  const planned = kind === "none" ? {} : await planFor(kind!, io);
  io.output("plan", JSON.stringify(planned));
  io.out(`Plan: ${JSON.stringify(planned)}`);
};

async function planFor(kind: string, io: Io): Promise<object> {
  const planner = PLANNERS[kind];
  if (!planner) throw new Error(`Unknown plan "${kind}".`);
  const team = await teamIfSetUp(io);
  return team ? planner(team, io) : {};
}

/** Only planning accepts a missing config: a check that ran without one could pass what it should stop. */
async function teamIfSetUp(io: Io): Promise<Team | undefined> {
  try {
    return await loadTeam(io.env, io.cwd);
  } catch (error) {
    if (!(error instanceof MissingConfigError)) throw error;
    io.out(`not set up yet: no ${CONFIG_PATH} on ${error.ref}, so there's nothing to plan`);
    return undefined;
  }
}

async function planReview(team: Team, io: Io): Promise<object> {
  const number = positiveInt(String((await readEvent(io.env)).payload.pull_request?.number ?? ""), "The PR number");
  const [pr, files] = await Promise.all([io.github.pulls.get(number), io.github.pulls.files(number)]);
  // Trusting the label here only saves runs: require-reviews checks that the owner added it.
  return {
    pr: String(number),
    reviewers: reviewersFor(team, pr, files, pr.labels.includes(REVIEW.skip)).map((role) => ({ role: role.id })),
  };
}

/**
 * engine agent-settings <role>: how _agent.yml runs the role, as the output settings.
 * ONE_OFF=true raises the limits. STAGE names the stage whose task the agent does. REVIEW=true: it reviews a PR.
 */
export const settings: Command = async (args, io) => {
  const [role] = expectArgs(args, ["role"], "agent-settings");
  const team = await loadTeam(io.env, io.cwd);
  io.output(
    "settings",
    JSON.stringify(
      agentSettings(team, role!, {
        oneOff: io.env.ONE_OFF === "true",
        stageId: io.env.STAGE || undefined,
        review: io.env.REVIEW === "true",
      }),
    ),
  );
};
