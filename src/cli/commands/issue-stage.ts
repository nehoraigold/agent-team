import { Claim } from "../../engine/claim.ts";
import { Finish } from "../../engine/finish.ts";
import { Gates } from "../../engine/gates.ts";
import { LoadInstructions } from "../../engine/instructions.ts";
import { readRunOutcome } from "../../engine/run-outcome.ts";
import { DefaultBranchFiles } from "../../config/config-sources.ts";
import { ROOT } from "../../root.ts";
import { engineContext, runUrl } from "../context.ts";
import { loadTeam, positiveInt } from "../environment.ts";
import { defaultBranch } from "../io.ts";
import { expectArgs, type Command } from "./command.ts";

/** engine claim <stage>: claims the next issue, or EVENT_ISSUE if it's ready, and outputs its number (or ""). */
export const claim: Command = async (args, io) => {
  const [stageId] = expectArgs(args, ["stage"], "claim");
  const context = await engineContext(io);
  const stage = context.team.stageById(stageId!);
  if (!stage) throw new Error(`"${stageId}" isn't an active stage in this repo.`);
  const eventIssue = io.env.EVENT_ISSUE ? positiveInt(io.env.EVENT_ISSUE, "EVENT_ISSUE") : undefined;
  const number = await new Claim(context, new Gates(context)).run(stage, eventIssue);
  io.output("number", number === undefined ? "" : String(number));
};

/** engine finish <stage> <issue>: after the agent ran. Exits 1 if the run didn't finish. */
export const finish: Command = async (args, io) => {
  const [stageId, issueText] = expectArgs(args, ["stage", "issue"], "finish");
  const context = await engineContext(io);
  const stage = context.team.stageById(stageId!);
  if (!stage) throw new Error(`"${stageId}" isn't an active stage in this repo.`);
  const outcome = await readRunOutcome({
    outcome: io.env.AGENT_OUTCOME,
    conclusion: io.env.AGENT_CONCLUSION,
    executionFile: io.env.EXECUTION_FILE,
  });
  const finished = await new Finish(context).run(stage, positiveInt(issueText, "The issue"), outcome, runUrl(io.env));
  return finished ? 0 : 1;
};

/** engine instructions <role> <folder>: writes the agent's trusted instructions into folder. */
export const instructions: Command = async (args, io) => {
  const [roleId, folder] = expectArgs(args, ["role", "folder"], "instructions");
  const team = await loadTeam(io.env, io.cwd);
  const loader = new LoadInstructions(ROOT, new DefaultBranchFiles(defaultBranch(io.env), io.cwd), team);
  const written = await loader.run(team.role(roleId!), folder!);
  io.out(`Trusted instructions: ${written.join(", ")}.`);
};
