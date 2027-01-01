import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import type { Catalog, LabelStyles, Role, Stage, TransitionRule } from "./catalog.ts";

type Raw = Record<string, any>;

/** Reads the catalog from agent-team's catalog/ folder. */
export async function loadCatalog(folder: string): Promise<Catalog> {
  const read = async (name: string): Promise<any> => parse(await readFile(join(folder, name), "utf8"));
  const [roles, stages, transitions, labels] = await Promise.all(
    ["roles.yml", "stages.yml", "transitions.yml", "labels.yml"].map(read),
  );
  return {
    roles: Object.entries(roles as Raw).map(([id, raw]) => toRole(id, raw)),
    stages: (stages as Raw[]).map(toStage),
    transitions: transitions as TransitionRule[],
    labels: toLabelStyles(labels),
  };
}

function toRole(id: string, raw: Raw): Role {
  return { id, handle: raw.handle, title: raw.title, reviews: raw.reviews === true, routine: raw.routine };
}

function toStage(raw: Raw): Stage {
  return {
    id: raw.id,
    roleId: raw.role,
    doing: raw.doing,
    next: raw.next ?? [],
    optional: raw.optional === true,
    gate: raw.gate,
  };
}

function toLabelStyles(raw: Raw): LabelStyles {
  const { fixed_statuses: fixedStatuses, ...rest } = raw;
  return { ...rest, fixedStatuses } as LabelStyles;
}
