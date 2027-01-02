import type { Timeline } from "../github/issues.ts";
import { isQuestion } from "../protocol/protocol.ts";

/** What was asked on an issue or PR. In a public repo anyone can write a fake question, so only askers count. */
export class Questions {
  private readonly timeline: Pick<Timeline, "events">;
  private readonly askers: ReadonlySet<string>;

  constructor(timeline: Pick<Timeline, "events">, askers: ReadonlySet<string>) {
    this.timeline = timeline;
    this.askers = askers;
  }

  /** The last "Needs human" comment by one of the askers. */
  async lastOn(number: number): Promise<string | undefined> {
    const events = await this.timeline.events(number);
    return events.findLast(({ actor, body }) => body !== undefined && this.askers.has(actor) && isQuestion(body))?.body;
  }
}
