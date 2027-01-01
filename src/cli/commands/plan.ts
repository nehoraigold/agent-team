import { agentSettings, fixConflictsPlan, routineTask } from "../../engine/agent-settings.ts";
import { planPipeline } from "../../engine/pipeline-plan.ts";
import { reviewersFor } from "../../engine/reviews.ts";
import { REVIEW } from "../../protocol/protocol.ts";
import { loadTeam, positiveInt, requireEnv } from "../environment.ts";
import { readEvent } from "../context.ts";
import type { Io } from "../io.ts";
import { expectArgs, type Command } from "./command.ts";

/**
 * engine plan <pipeline|review|routine|fix-conflicts|none>: what a public workflow runs for this event, as the
 * output plan. "none" plans nothing and needs no config: workflows that only need the pin use it.
 */
export const plan: Command = async (args, io) => {
  const [kind] = expectArgs(args, ["pipeline|review|routine|fix-conflicts|none"], "plan");
  const planned = kind === "none" ? {} : await planFor(kind!, io);
  io.output("plan", JSON.stringify(planned));
  io.out(`Plan: ${JSON.stringify(planned)}`);
};

async function planFor(kind: string, io: Io): Promise<object> {
  const team = await loadTeam(io.env, io.cwd);
  if (kind === "pipeline")
    return planPipeline(team, await readEvent(io.env), requireEnv(io.env, "GITHUB_REPOSITORY_OWNER"));
  if (kind === "routine") return routineTask(team, requireEnv(io.env, "ROUTINE_ROLE"), io.env.ROUTINE_TASK ?? "");
  if (kind === "fix-conflicts") return fixConflictsPlan(team, positiveInt(io.env.PR, "PR"));
  if (kind !== "review") throw new Error(`Unknown plan "${kind}".`);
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
