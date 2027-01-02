export type ReplyKind = "approved" | "approved with changes" | "other";

/** The sign-off line: "approved" in any case, with at most a trailing period. */
const SIGN_OFF = /^approved\.?$/i;

/**
 * How the owner's reply to a sign-off question reads (WORKFLOW.md, "Owner sign-off: gates"). Only a reply whose
 * first line is "approved" signs off. Alone, it approves. With more lines, those lines are the changes to apply.
 */
export function classifyReply(reply: string): ReplyKind {
  const [first, ...rest] = reply.trim().split(/\r?\n/);
  if (!SIGN_OFF.test(first!.trim())) return "other";
  return rest.some((line) => line.trim() !== "") ? "approved with changes" : "approved";
}
