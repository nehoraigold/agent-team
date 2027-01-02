export type Section = "question" | "ready PR" | "PR question" | "platform" | "failed CI" | "labels" | "on hold";

/** One thing that waits on the owner. */
export interface InboxItem {
  readonly section: Section;
  /** What the owner does, such as "Answer #30". */
  readonly todo: string;
  readonly title: string;
  readonly url: string;
  /** The question's full text. */
  readonly quote?: string;
}

/** Finds the items of one kind. Sources get only reading methods, so none can change GitHub. */
export interface InboxSource {
  items(): Promise<readonly InboxItem[]>;
}
