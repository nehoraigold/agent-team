import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import type { Catalog, CommentKind, LabelStyles, Limits, Role, Stage, TransitionRule, Trust } from "./catalog.ts";

type Raw = Record<string, any>;

const FILES = [
  "roles.yml",
  "stages.yml",
  "transitions.yml",
  "comments.yml",
  "labels.yml",
  "limits.yml",
  "trust.yml",
  "tools.yml",
];

/** Reads the catalog from agent-team's catalog/ folder. */
export async function loadCatalog(folder: string): Promise<Catalog> {
  const read = async (name: string): Promise<any> => parse(await readFile(join(folder, name), "utf8"));
  const [roles, stages, transitions, comments, labels, limits, trust, tools] = await Promise.all(FILES.map(read));
  return {
    roles: Object.entries(roles as Raw).map(([id, raw]) => toRole(id, raw)),
    stages: (stages as Raw[]).map(toStage),
    transitions: transitions as TransitionRule[],
    comments: comments as CommentKind[],
    labels: toLabelStyles(labels),
    limits: toLimits(limits),
    trust: trust as Trust,
    tools: tools as string[],
  };
}

function toRole(id: string, raw: Raw): Role {
  return {
    id,
    handle: raw.handle,
    header: raw.header,
    title: raw.title,
    reviews: raw.reviews,
    unskippable: raw.unskippable === true,
    builds: raw.builds === true,
    routine: raw.routine,
    local: raw.local === true,
    model: raw.model,
    maxTurns: raw.max_turns,
    timeout: raw.timeout,
    setup: raw.setup === true,
  };
}

function toStage(raw: Raw): Stage {
  return {
    id: raw.id,
    roleId: raw.role,
    doing: raw.doing,
    task: raw.task,
    next: raw.next ?? [],
    optional: raw.optional === true,
    gate: raw.gate,
    wip: raw.wip,
    arrows: raw.arrows ?? {},
    ignoresDependencies: raw.ignores_dependencies === true,
  };
}

function toLabelStyles(raw: Raw): LabelStyles {
  const { fixed_statuses: fixedStatuses, ...rest } = raw;
  return { ...rest, fixedStatuses } as LabelStyles;
}

function toLimits(raw: Raw): Limits {
  return {
    openAgentPrs: raw.open_agent_prs,
    developer: raw.developer,
    planning: raw.planning,
    reviewRounds: raw.review_rounds,
    unfinishedRuns: raw.unfinished_runs,
    retries: raw.retries,
    retryLookbackDays: raw.retry_lookback_days,
    weeklyTechDebt: raw.weekly_tech_debt,
    oneOff: { maxTurns: raw.one_off.max_turns, timeout: raw.one_off.timeout },
  };
}
