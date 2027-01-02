import { ProtectedPaths } from "../../engine/protected-paths.ts";
import { RERUN_LIMIT_DAYS, RerunReviews } from "../../engine/rerun-reviews.ts";
import { ReviewRounds } from "../../engine/review-rounds.ts";
import { parseVerdict, reviewersFor, skippedByOwner } from "../../engine/reviews.ts";
import { REVIEW } from "../../protocol/protocol.ts";
import { engineContext } from "../context.ts";
import { loadTeam, positiveInt, requireEnv } from "../environment.ts";
import { since } from "../since.ts";
import { expectArgs, type Command } from "./command.ts";

/** engine start-review <role> <pr>: a new review clears the reviewer's earlier approval. */
export const startReview: Command = async (args, io) => {
  const [roleId, prText] = expectArgs(args, ["role", "pr"], "start-review");
  const team = await loadTeam(io.env, io.cwd);
  await io.github.issues.removeLabel(positiveInt(prText, "The PR"), REVIEW.approved(team.role(roleId!).handle));
};

/** engine check-paths <role> <pr>: exits 1 if the role may not work on the PR because of the paths it changes. */
export const checkPaths: Command = async (args, io) => {
  const [roleId, prText] = expectArgs(args, ["role", "pr"], "check-paths");
  const team = await loadTeam(io.env, io.cwd);
  const owner = requireEnv(io.env, "GITHUB_REPOSITORY_OWNER");
  const verdict = await new ProtectedPaths(io.github.pulls, owner, team.protectedPaths).check(
    positiveInt(prText, "The PR"),
    team.role(roleId!),
  );
  if (verdict.allowed) io.out(verdict.reason);
  else io.err(`::error::${verdict.reason}`);
  return verdict.allowed ? 0 : 1;
};

/**
 * engine check-verdict <role> <pr>: passes the reviewer's job only if its structured output (STRUCTURED_OUTPUT)
 * says "approved". require-reviews trusts the job's result, never the labels, which any agent can change.
 */
export const checkVerdict: Command = async (args, io) => {
  const [roleId, prText] = expectArgs(args, ["role", "pr"], "check-verdict");
  const title = (await loadTeam(io.env, io.cwd)).role(roleId!).title;
  const pr = positiveInt(prText, "The PR");
  const verdict = parseVerdict(io.env.STRUCTURED_OUTPUT);
  if (verdict === "approved") return void io.out(`PR #${pr}: the ${title} approved.`);
  if (verdict)
    io.out(`PR #${pr}: the ${title}'s verdict is "${verdict}", so this job fails and the PR can't merge yet.`);
  else if (!io.env.AGENT_CONCLUSION)
    io.err(
      `::error::The ${title} didn't run, so nobody reviewed PR #${pr}. The steps above say why. The owner can add "${REVIEW.skip}".`,
    );
  else io.err(`::error::The ${title} ended without a verdict on PR #${pr}. A sweep runs it again.`);
  return 1;
};

/**
 * engine require-reviews <pr> <result>: the required check. result is the reviewer jobs' result, and a reviewer
 * job passes only when that reviewer approved. So it passes when every reviewer approved this commit, or when
 * the PR needs none: a draft, or "review: skip" that the owner added. It never reads approval labels.
 */
export const requireReviews: Command = async (args, io) => {
  const [prText, result] = expectArgs(args, ["pr", "result"], "require-reviews");
  const team = await loadTeam(io.env, io.cwd);
  const number = positiveInt(prText, "The PR");
  const owner = requireEnv(io.env, "GITHUB_REPOSITORY_OWNER");
  const [pr, files, events] = await Promise.all([
    io.github.pulls.get(number),
    io.github.pulls.files(number),
    io.github.timeline.events(number),
  ]);
  const reviewers = reviewersFor(team, pr, files, skippedByOwner(events, owner));
  if (reviewers.length === 0) return void io.out(`PR #${number} needs no review.`);
  if (result === "success") return void io.out(`Every reviewer approved PR #${number} at this commit.`);
  io.err("::error::A reviewer didn't approve this commit, or didn't finish. See the reviewer jobs in this run.");
  return 1;
};

/** engine review-rounds <pr> <owner-review>: outputs allowed=true if the feedback may go back to the builder. */
export const reviewRounds: Command = async (args, io) => {
  const [prText, ownerReview] = expectArgs(args, ["pr", "owner-review"], "review-rounds");
  const rounds = new ReviewRounds(await engineContext(io));
  io.output("allowed", String(await rounds.allowed(positiveInt(prText, "The PR"), ownerReview === "true")));
};

/** engine rerun-reviews <pr>: after the builder answered feedback, runs the reviewers again if it pushed nothing. */
export const rerunReviews: Command = async (args, io) => {
  const [prText] = expectArgs(args, ["pr"], "rerun-reviews");
  const reviews = new RerunReviews(await engineContext(io), since(io, RERUN_LIMIT_DAYS));
  await reviews.rerun(positiveInt(prText, "The PR"));
};
