import type { LabelStyle, ValueGroup } from "../catalog/catalog.ts";
import type { Team } from "../team/team.ts";
import { statesOf } from "../status/status-vocabulary.ts";
import { FIXED_STATUSES } from "../status/status.ts";
import { REVIEW, gateLabel, type GateKind } from "../protocol/protocol.ts";
import type { Label } from "./label.ts";

const MAX_DESCRIPTION = 100;

export class LabelError extends Error {}

/** Every label a team's protocol needs (CONTRACT.md §5.8), generated from the catalog and the repo's config. */
export function desiredLabels(team: Team): readonly Label[] {
  const groups = [statusLabels, priorityLabels, typeLabels, areaLabels, gateLabels, reviewLabels];
  return groups.flatMap((labelsOf) => labelsOf(team)).map(checked);
}

function statusLabels(team: Team): Label[] {
  const { statuses, fixedStatuses } = team.catalog.labels;
  const byRole = team.stages.flatMap((stage) => {
    const role = team.roleOf(stage);
    const fill = { title: role.title, doing: stage.doing };
    return statesOf(stage).map((state) => styled(`${role.handle}: ${state}`, style(statuses, state), fill));
  });
  return [...byRole, ...FIXED_STATUSES.map((name) => styled(name, style(fixedStatuses, name), {}))];
}

function priorityLabels(team: Team): Label[] {
  return Object.entries(team.catalog.labels.priorities).map(([name, labelStyle]) => styled(name, labelStyle, {}));
}

function typeLabels(team: Team): Label[] {
  const types = team.catalog.labels.types.values;
  return Object.entries(types).map(([name, labelStyle]) => styled(`type: ${name}`, labelStyle, {}));
}

function areaLabels(team: Team): Label[] {
  return valueLabels("area", team.catalog.labels.areas, {});
}

function gateLabels(team: Team): Label[] {
  return team.gatedStages.flatMap((stage) => {
    const words = stage.id.replaceAll("-", " ");
    const group = team.catalog.labels.gates;
    return Object.entries(group.values).map(([kind, description]) =>
      styled(gateLabel(stage.id, kind as GateKind), { color: group.color, description }, { stage: words }),
    );
  });
}

function reviewLabels(team: Team): Label[] {
  const group = team.catalog.labels.reviews;
  const approvals = team.reviewers.map((role) =>
    styled(REVIEW.approved(role.handle), { color: group.color, description: group.approved }, { title: role.title }),
  );
  return [...approvals, ...valueLabels("review", group, {})];
}

function valueLabels(prefix: string, group: ValueGroup, fill: Record<string, string>): Label[] {
  return Object.entries(group.values).map(([value, description]) =>
    styled(`${prefix}: ${value}`, { color: group.color, description }, fill),
  );
}

function style(styles: Readonly<Record<string, LabelStyle>>, key: string): LabelStyle {
  const found = styles[key];
  if (!found) throw new LabelError(`catalog/labels.yml has no style for "${key}".`);
  return found;
}

function styled(name: string, labelStyle: LabelStyle, fill: Readonly<Record<string, string>>): Label {
  const description = labelStyle.description.replace(/\{(\w+)\}/g, (placeholder, key: string) => {
    const value = fill[key];
    if (value === undefined) throw new LabelError(`No value for ${placeholder} in the label "${name}".`);
    return value;
  });
  return { name, color: labelStyle.color, description };
}

function checked(label: Label): Label {
  if (label.description.length > MAX_DESCRIPTION) {
    throw new LabelError(`The description of "${label.name}" is over ${MAX_DESCRIPTION} characters.`);
  }
  return label;
}
