export const STATES = ["backlog", "to do", "working", "asking owner", "blocked"] as const;
export type State = (typeof STATES)[number];

export const FIXED_STATUSES = ["owner: to do", "in review"] as const;
export type FixedStatus = (typeof FIXED_STATUSES)[number];

/** An issue's position: a role and its state ("architect: to do"), or a status with no role ("in review"). */
export type Status =
  | { readonly kind: "role"; readonly handle: string; readonly state: State }
  | { readonly kind: "fixed"; readonly name: FixedStatus };

export function formatStatus(status: Status): string {
  return status.kind === "role" ? `${status.handle}: ${status.state}` : status.name;
}

/** Reads a label as a status, or undefined if it isn't one. Doesn't check the handle exists. */
export function parseStatus(label: string): Status | undefined {
  if ((FIXED_STATUSES as readonly string[]).includes(label)) return { kind: "fixed", name: label as FixedStatus };
  const match = /^([a-z][a-z0-9-]*): (.+)$/.exec(label);
  if (!match || !(STATES as readonly string[]).includes(match[2]!)) return undefined;
  return { kind: "role", handle: match[1]!, state: match[2] as State };
}
