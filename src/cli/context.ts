import { readFile } from "node:fs/promises";
import type { Actor } from "../catalog/catalog.ts";
import { MoveConditions } from "../commands/move-conditions.ts";
import { SetStatus } from "../commands/set-status.ts";
import type { EngineContext } from "../engine/context.ts";
import type { GithubEvent } from "../engine/event.ts";
import { ActorStatuses } from "../engine/actor-statuses.ts";
import { ENTRY_POINTS } from "../protocol/protocol.ts";
import { StatusVocabulary } from "../status/status-vocabulary.ts";
import { TransitionPolicy } from "../status/transition-policy.ts";
import type { Team } from "../team/team.ts";
import { loadTeam, requireEnv } from "./environment.ts";
import type { Io } from "./io.ts";

/** The engine's view of the calling repo, as a command builds it from its Io. */
export async function engineContext(io: Io): Promise<EngineContext & { writerFor(actor: Actor): ActorStatuses }> {
  const team = await loadTeam(io.env, io.cwd);
  return contextFor(team, io);
}

export function contextFor(team: Team, io: Io): EngineContext & { writerFor(actor: Actor): ActorStatuses } {
  const vocabulary = new StatusVocabulary(team);
  const setStatus = new SetStatus(
    io.github.issueLabels,
    vocabulary,
    new TransitionPolicy(team, team.catalog.transitions),
    new MoveConditions(io.github),
    (handle) => team.headerOf(handle),
  );
  const writerFor = (actor: Actor) => new ActorStatuses(setStatus, actor, io.out);
  return {
    team,
    github: io.github,
    vocabulary,
    statuses: writerFor("engine"),
    owner: requireEnv(io.env, "GITHUB_REPOSITORY_OWNER"),
    log: io.out,
    writerFor,
  };
}

export async function readEvent(env: NodeJS.ProcessEnv): Promise<GithubEvent> {
  const payload = JSON.parse(await readFile(requireEnv(env, "GITHUB_EVENT_PATH"), "utf8"));
  return { name: requireEnv(env, "GITHUB_EVENT_NAME"), payload };
}

/** A link to this workflow run, for comments. */
/** Where the owner finds the pipeline's runs, when the run in question isn't known. */
export function pipelineRunsUrl(env: NodeJS.ProcessEnv): string {
  return `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/workflows/${ENTRY_POINTS.pipeline}`;
}

export function runUrl(env: NodeJS.ProcessEnv): string {
  return `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`;
}
