import { ProtectedPaths } from "../../engine/protected-paths.ts";
import { ReviewRounds } from "../../engine/review-rounds.ts";
import { missingReviews, reviewersFor, verdictOf } from "../../engine/reviews.ts";
import { REVIEW } from "../../protocol/protocol.ts";
import { engineContext } from "../context.ts";
import { loadTeam, positiveInt, requireEnv } from "../environment.ts";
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
  const verdict = await new ProtectedPaths(io.github.pulls, owner).check(
    positiveInt(prText, "The PR"),
    team.role(roleId!),
  );
  if (verdict.allowed) io.out(verdict.reason);
  else io.err(`::error::${verdict.reason}`);
  return verdict.allowed ? 0 : 1;
};

/** engine check-verdict <role> <pr>: exits 1 if the reviewer ended without approving or requesting changes. */
export const checkVerdict: Command = async (args, io) => {
  const [roleId, prText] = expectArgs(args, ["role", "pr"], "check-verdict");
  if (!io.env.AGENT_CONCLUSION) {
    io.out(
      "The agent didn't run (claude-code-action skips PRs that change its workflow), so there's no verdict to check.",
    );
    return 0;
  }
  const team = await loadTeam(io.env, io.cwd);
  const pr = positiveInt(prText, "The PR");
  const role = team.role(roleId!);
  const verdict = verdictOf((await io.github.pulls.get(pr)).labels, role);
  if (verdict) io.out(`PR #${pr}: the ${role.title} ${verdict === "approved" ? "approved" : "requested changes"}.`);
  else
    io.err(
      `::error::The ${role.title} ended without approving PR #${pr} or requesting changes. A sweep runs it again.`,
    );
  return verdict ? 0 : 1;
};

/**
 * engine require-reviews <pr> <result>: the required check. result is the reviewer jobs' result, so a reviewer
 * that didn't finish fails it, even on the owner's PR. The reviewers are planned again, the same way.
 */
export const requireReviews: Command = async (args, io) => {
  const [prText, result] = expectArgs(args, ["pr", "result"], "require-reviews");
  const team = await loadTeam(io.env, io.cwd);
  const number = positiveInt(prText, "The PR");
  const [pr, files] = await Promise.all([io.github.pulls.get(number), io.github.pulls.files(number)]);
  const reviewers = reviewersFor(team, pr, files);
  if (reviewers.length > 0 && result !== "success") {
    io.err("::error::A reviewer didn't finish, so part of this commit wasn't reviewed. See its job in this run.");
    return 1;
  }
  if (pr.author === requireEnv(io.env, "GITHUB_REPOSITORY_OWNER"))
    return void io.out("The owner's PR: the owner merges it by hand.");
  const missing = missingReviews(pr.labels, reviewers);
  if (missing) io.err(`::error::${missing}`);
  else io.out(`PR #${number} has every review it needs.`);
  return missing ? 1 : 0;
};

/** engine review-rounds <pr> <owner-review>: outputs allowed=true if the feedback may go back to the builder. */
export const reviewRounds: Command = async (args, io) => {
  const [prText, ownerReview] = expectArgs(args, ["pr", "owner-review"], "review-rounds");
  const rounds = new ReviewRounds(await engineContext(io));
  io.output("allowed", String(await rounds.allowed(positiveInt(prText, "The PR"), ownerReview === "true")));
};
