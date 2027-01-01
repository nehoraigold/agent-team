import type { InboxItem, Section } from "./inbox.ts";

/** The item for an issue or PR that waits for an answer. It's listed even when its question can't be found. */
export function questionItem(
  section: Section,
  asked: { readonly number: number; readonly title: string; readonly url: string },
  question: string | undefined,
): InboxItem {
  const { number, title, url } = asked;
  if (question === undefined)
    return { section, todo: `Answer #${number} (found no question from the team, so read it there)`, title, url };
  return { section, todo: `Answer #${number}`, title, url, quote: question };
}
