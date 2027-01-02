import type { Actor } from "../catalog/actors.ts";
import type { SetStatus } from "../commands/set-status.ts";
import type { StatusWriter } from "./context.ts";

/** A StatusWriter that goes through SetStatus, so the engine obeys the same transition rules as agents. */
export class ActorStatuses implements StatusWriter {
  private readonly setStatus: SetStatus;
  private readonly actor: Actor;
  private readonly log: (line: string) => void;

  constructor(setStatus: SetStatus, actor: Actor, log: (line: string) => void) {
    this.setStatus = setStatus;
    this.actor = actor;
    this.log = log;
  }

  async set(issue: number, status: string): Promise<void> {
    this.log(await this.setStatus.run(issue, status, { actor: this.actor }));
  }
}
