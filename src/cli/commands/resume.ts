import { RerunReviews } from "../../engine/rerun-reviews.ts";
import { Resume } from "../../engine/resume.ts";
import { ENTRY_POINTS } from "../../protocol/protocol.ts";
import { engineContext, readEvent } from "../context.ts";
import { since } from "../since.ts";
import { expectArgs, type Command } from "./command.ts";

/** engine resume: on a new comment, turns the owner's answer into the next status and runs the pipeline. */
export const resume: Command = async (args, io) => {
  expectArgs(args, [], "resume");
  const { payload } = await readEvent(io.env);
  const context = await engineContext(io);
  const reviews = new RerunReviews(context, since(io, context.team.catalog.limits.retryLookbackDays));
  const answered = await new Resume(context, context.writerFor("resume"), reviews).run({
    issue: payload.issue.number,
    isPullRequest: payload.issue.pull_request !== undefined,
    labels: payload.issue.labels.map((label: { name: string }) => label.name),
    body: payload.comment.body ?? "",
    authorLogin: payload.comment.user.login,
    authorId: payload.comment.user.id,
  });
  if (answered) await io.github.actions.dispatch(ENTRY_POINTS.pipeline);
};
