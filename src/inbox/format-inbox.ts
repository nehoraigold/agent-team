import type { InboxItem, Section } from "./inbox.ts";

/** The order the sections print in. */
const RANK: Readonly<Record<Section, number>> = {
  question: 1,
  "ready PR": 2,
  "PR question": 3,
  platform: 4,
  "failed CI": 5,
  labels: 6,
  "on hold": 7,
};

/** The list as the owner reads it: one line per item, with a question's text indented below its line. */
export function formatInbox(items: readonly InboxItem[]): readonly string[] {
  const lines = [...items].sort((a, b) => RANK[a.section] - RANK[b.section]).flatMap(linesOf);
  return items.every((item) => item.section === "on hold") ? ["Nothing waits on you.", ...lines] : lines;
}

function linesOf({ todo, title, url, quote }: InboxItem): readonly string[] {
  const quoted = quote?.split(/\r?\n/).map((line) => `    > ${line}`.trimEnd()) ?? [];
  return [`- ${todo}: ${title} ${url}`, ...quoted];
}
