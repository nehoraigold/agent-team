import { AREA_PLATFORM, REVIEW } from "../protocol/protocol.ts";
import type { Team } from "../team/team.ts";
import { parseStatus } from "../status/status.ts";
import type { GithubEvent } from "./event.ts";

export interface StageJob {
  readonly stage: string;
  readonly role: string;
}

/** What pipeline.yml runs for one event. Numbers are strings, because workflow inputs and outputs are. */
export interface PipelinePlan {
  /** Each stage that may claim an issue now: one for a label event, every one for a sweep. */
  readonly stages: readonly StageJob[];
  readonly issue: string;
  readonly housekeeping: boolean;
  /** A PR whose review feedback goes back to its builder. */
  readonly feedback_pr: string;
  readonly feedback_role: string;
  readonly owner_review: boolean;
}

export type HousekeepingScope =
  { readonly kind: "none" | "all" } | { readonly kind: "status" | "backlog"; readonly issue: number };

/** What the housekeeping job does: everything in a sweep, or one issue that was just filed or sent to backlog. */
/** The events whose pipeline runs can claim an issue: those for which planPipeline plans stages. */
export const CLAIMING_EVENTS = ["issues", "schedule", "workflow_dispatch"] as const;

export function housekeepingScope(event: GithubEvent): HousekeepingScope {
  if (event.name === "schedule" || event.name === "workflow_dispatch") return { kind: "all" };
  if (event.name !== "issues") return { kind: "none" };
  const issue = Number(event.payload.issue.number);
  if (event.payload.action === "opened") return { kind: "status", issue };
  const status = parseStatus(event.payload.label?.name ?? "");
  return status?.kind === "role" && status.state === "backlog" ? { kind: "backlog", issue } : { kind: "none" };
}

export function planPipeline(team: Team, event: GithubEvent, owner: string): PipelinePlan {
  const none: PipelinePlan = {
    stages: [],
    issue: "",
    housekeeping: false,
    feedback_pr: "",
    feedback_role: "",
    owner_review: false,
  };
  const plan = { ...none, housekeeping: housekeepingScope(event).kind !== "none" };
  const runnable = team.stages.filter((stage) => !team.roleOf(stage).local);
  const job = (stage: (typeof runnable)[number]): StageJob => ({ stage: stage.id, role: stage.roleId });
  if (event.name === "schedule" || event.name === "workflow_dispatch") return { ...plan, stages: runnable.map(job) };
  if (event.name === "issues" && event.payload.action === "labeled") {
    const status = parseStatus(event.payload.label?.name ?? "");
    const stage = status?.kind === "role" && status.state === "to do" ? team.stageOf(status.handle) : undefined;
    const issue = String(event.payload.issue.number);
    return stage && runnable.includes(stage) ? { ...plan, stages: [job(stage)], issue } : plan;
  }
  return { ...plan, ...feedback(team, event, owner) };
}

function feedback(team: Team, event: GithubEvent, owner: string): Partial<PipelinePlan> {
  const pr = event.payload.pull_request;
  const builder = team.ciRoles.find((role) => role.builds);
  if (!pr || !builder || pr.labels?.some((label: { name: string }) => label.name === AREA_PLATFORM)) return {};
  const found = { feedback_pr: String(pr.number), feedback_role: builder.id };
  if (event.name === "pull_request" && event.payload.label?.name === REVIEW.changesRequested) return found;
  const review = event.payload.review;
  const byOwner = review?.state === "changes_requested" && review.user.login === owner;
  if (event.name === "pull_request_review" && byOwner && pr.user.login === team.catalog.trust.bot) {
    return { ...found, owner_review: true };
  }
  return {};
}
