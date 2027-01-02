import type { Actor } from "../../src/catalog/actors.ts";
import { MoveConditions } from "../../src/commands/move-conditions.ts";
import { SetStatus } from "../../src/commands/set-status.ts";
import { Claim } from "../../src/engine/claim.ts";
import { Finish } from "../../src/engine/finish.ts";
import { Gates } from "../../src/engine/gates.ts";
import { RerunReviews } from "../../src/engine/rerun-reviews.ts";
import { Resume } from "../../src/engine/resume.ts";
import type { RunOutcome } from "../../src/engine/run-outcome.ts";
import { SortByDependencies } from "../../src/engine/sort-by-dependencies.ts";
import { TransitionPolicy } from "../../src/status/transition-policy.ts";
import type { Team } from "../../src/team/team.ts";
import { BOT, ENGINE, OWNER, engineFor } from "./engine.ts";
import { FakeGitHub } from "./fake-github.ts";

type Engine = Awaited<ReturnType<typeof engineFor>>;

const ISSUE = 2;
const DEPENDENCY = 9;

/**
 * One issue that moves through a team's real engine, as the owner, its agents and the engine act on it. Every
 * label change lands on its timeline as whoever made it, so the gate rules see what they'd see on GitHub.
 */
export class GatedIssue {
  readonly github: FakeGitHub;
  private readonly engine: Engine;
  private readonly setStatus: SetStatus;

  private constructor(engine: Engine) {
    const { team, github, context } = engine;
    this.engine = engine;
    this.github = github;
    this.setStatus = new SetStatus(
      github.issueLabels,
      context.vocabulary,
      new TransitionPolicy(team, team.catalog.transitions),
      new MoveConditions(github),
      (handle) => team.headerOf(handle),
    );
  }

  static async create(team: Team, status: string): Promise<GatedIssue> {
    const github = new FakeGitHub()
      .addIssue({ number: ISSUE, labels: [status], body: `Depends on: #${DEPENDENCY}` })
      .addIssue({ number: DEPENDENCY, open: false });
    return new GatedIssue(await engineFor(team, github));
  }

  get labels(): readonly string[] {
    return this.github.labelsOf(ISSUE);
  }

  get comments(): readonly string[] {
    return this.github.commentsOn(ISSUE);
  }

  /** Whether the role's stage took the issue. */
  async claim(handle: string): Promise<boolean> {
    this.github.actor = ENGINE;
    const { context } = this.engine;
    return (await new Claim(context, new Gates(context)).run(this.stage(handle), ISSUE)) === ISSUE;
  }

  /** The agent of the role that holds the issue moves it. */
  async agentSets(status: string, reason?: string): Promise<void> {
    this.github.actor = BOT;
    await this.move("agent", status, reason);
  }

  async ownerSets(status: string): Promise<void> {
    this.github.actor = OWNER;
    await this.move("owner", status);
  }

  /** The owner comments, and the engine reads it. Whether it answered a question. */
  async ownerSays(body: string): Promise<boolean> {
    this.github.record(ISSUE, { kind: "commented", body, actor: OWNER });
    this.github.actor = ENGINE;
    const { context } = this.engine;
    const reviews = new RerunReviews(context, "2026-01-01T00:00:00Z");
    return new Resume(context, context.writerFor("resume"), reviews).run({
      issue: ISSUE,
      isPullRequest: false,
      labels: this.labels,
      body,
      authorLogin: OWNER,
      authorId: 1,
    });
  }

  /** The engine finishes for the role's run, after the agent stopped. Whether the run finished. */
  async runEnds(handle: string, outcome: RunOutcome): Promise<boolean> {
    this.github.actor = ENGINE;
    return new Finish(this.engine.context).run(this.stage(handle), ISSUE, outcome, "https://run");
  }

  /** Someone adds a label by hand, past the engine. */
  async addLabel(label: string, actor: string): Promise<void> {
    this.github.actor = actor;
    await this.github.issues.addLabel(ISSUE, label);
  }

  /** Someone removes a label by hand, past the engine. */
  async removeLabel(label: string, actor: string): Promise<void> {
    this.github.actor = actor;
    await this.github.issues.removeLabel(ISSUE, label);
  }

  /** Opens or closes the issue this one depends on. */
  setDependencyOpen(open: boolean): void {
    this.github.addIssue({ number: DEPENDENCY, open });
  }

  /** The sweep moves the issue between backlog and to do. */
  async sweepDependencies(): Promise<void> {
    this.github.actor = ENGINE;
    await new SortByDependencies(this.engine.context).run();
  }

  private async move(actor: Actor, status: string, reason?: string): Promise<void> {
    const held = this.engine.context.vocabulary.find(this.labels)[0];
    const handle = actor === "agent" && held?.kind === "role" ? held.handle : undefined;
    await this.setStatus.run(ISSUE, status, handle === undefined ? { actor } : { actor, handle }, reason);
  }

  private stage(handle: string) {
    return this.engine.team.stageOf(handle)!;
  }
}
