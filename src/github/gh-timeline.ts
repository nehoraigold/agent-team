import type { GhApi } from "./gh-cli.ts";
import { ghList } from "./gh-pages.ts";
import type { Timeline, TimelineEvent } from "./issues.ts";

const KINDS = new Set(["labeled", "unlabeled", "commented"]);

/** An issue's or PR's timeline through "gh api", keeping only label changes and comments. */
export class GhTimeline implements Timeline {
  private readonly gh: GhApi;

  constructor(gh: GhApi) {
    this.gh = gh;
  }

  async events(issue: number): Promise<readonly TimelineEvent[]> {
    const items = await ghList(this.gh, `repos/{owner}/{repo}/issues/${issue}/timeline?per_page=100`);
    return items.filter((item) => KINDS.has(item.event)).map(toEvent);
  }
}

function toEvent(raw: any): TimelineEvent {
  if (raw.event === "commented") {
    return { kind: "commented", actor: raw.user.login, at: raw.created_at, body: raw.body ?? "" };
  }
  return { kind: raw.event, actor: raw.actor.login, at: raw.created_at, label: raw.label.name };
}
