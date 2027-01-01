export type ReplyKind = "approved" | "approved with changes" | "other";

// A "no" that ends the line before "approved" answers an earlier question. "Not" and "never" may just be wrapped.
const NEGATED = /(not|no(?![^\S\n]*\n\s*approve)|n't|n’t|never)(\s+(yet|really|quite))?\s+approved?([^a-z]|$)/;

/**
 * How the owner's reply to a sign-off question reads. "Approved" alone approves. A reply that says
 * "approve" or "approved", not negated, plus more ("A, approved", "Approved, but smaller") approves with changes.
 */
export function classifyReply(reply: string): ReplyKind {
  const lower = reply.toLowerCase();
  if (lower.replace(/[\s.!]/g, "") === "approved") return "approved";
  if (/(^|[^a-z])approved?([^a-z]|$)/.test(lower) && !NEGATED.test(lower)) return "approved with changes";
  return "other";
}
