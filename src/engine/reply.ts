export type ReplyKind = "approved" | "approved with changes" | "other";

const APPROVAL = String.raw`(?:i\s+)?approved?(?![a-z])`;
const OPTION = String.raw`(?:(?:option\s+)?[a-z]|yes)(?![a-z'’])`;
// A digit right after the dot makes it a version, such as 1.2.0, not the next answer.
const NUMBER = /(?:^|[\s,;]+)\d+[.)](?!\d)\s*/;

const APPROVES = new RegExp(`^${APPROVAL}`);
const OPTION_THEN_APPROVAL = new RegExp(`^${OPTION}[\\s,.;:–—-]+${APPROVAL}`);
// On one line, "no approved" refuses. On the next line, the approval is a sentence of its own.
const NO_THEN_APPROVAL = new RegExp(`^no[,.;]?[^\\S\\n]*\\n\\s*${APPROVAL}`);
const ANSWER = new RegExp(`^(?:${OPTION}|no)\\s*(?:$|[\\n,.;:(–—-])`);

/**
 * How the owner's reply to a sign-off question reads (WORKFLOW.md, "Owner sign-off: gates"). "Approved" alone
 * approves. A reply that starts by approving, after any option answers, approves with changes. "Approved"
 * anywhere else may be about something else, so it doesn't count.
 */
export function classifyReply(reply: string): ReplyKind {
  const text = reply.toLowerCase().replaceAll("\r\n", "\n").trim();
  if (text.replace(/[\s.!]/g, "") === "approved") return "approved";
  return startsByApproving(text) ? "approved with changes" : "other";
}

function startsByApproving(text: string): boolean {
  const [lead, ...answers] = text.split(NUMBER);
  return lead === "" ? answersApprove(answers) : APPROVES.test(text) || OPTION_THEN_APPROVAL.test(text);
}

/** Reads numbered answers in order, up to the first that approves or that isn't an answer. */
function answersApprove(answers: readonly string[]): boolean {
  for (const answer of answers) {
    if (signs(answer)) return true;
    if (!ANSWER.test(answer)) return false;
  }
  return false;
}

/** Whether a numbered answer is the approval, or is followed by it directly or in the next paragraph. */
function signs(answer: string): boolean {
  if ([APPROVES, OPTION_THEN_APPROVAL, NO_THEN_APPROVAL].some((pattern) => pattern.test(answer))) return true;
  const [first, next] = answer.split(/\n\s*\n\s*/);
  return ANSWER.test(first!) && next !== undefined && APPROVES.test(next);
}
