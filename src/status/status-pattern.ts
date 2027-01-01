import { FIXED_STATUSES, STATES, type FixedStatus, type State, type Status } from "./status.ts";

export type RoleRef = { readonly variable: "r" | "next" | "any" | "gate" | "gated" } | { readonly handle: string };

/** One side of a transition rule in catalog/transitions.yml. */
export type StatusPattern =
  | { readonly kind: "none" }
  | { readonly kind: "any" }
  | { readonly kind: "fixed"; readonly name: FixedStatus }
  | { readonly kind: "role"; readonly role: RoleRef; readonly state: State };

export class PatternError extends Error {}

const VARIABLES: Readonly<Record<string, RoleRef>> = {
  "‹r›": { variable: "r" },
  "‹next›": { variable: "next" },
  "‹any›": { variable: "any" },
  "‹gate›": { variable: "gate" },
  "‹gated›": { variable: "gated" },
};

export function parsePattern(text: string): StatusPattern {
  if (text === "none") return { kind: "none" };
  if (text === "*") return { kind: "any" };
  if ((FIXED_STATUSES as readonly string[]).includes(text)) return { kind: "fixed", name: text as FixedStatus };
  const match = /^(‹\w+›|[a-z][a-z0-9-]*): (.+)$/.exec(text);
  const role = match && (VARIABLES[match[1]!] ?? (match[1]!.startsWith("‹") ? undefined : { handle: match[1]! }));
  if (!match || !role || !(STATES as readonly string[]).includes(match[2]!)) {
    throw new PatternError(`Not a status pattern: "${text}"`);
  }
  return { kind: "role", role, state: match[2] as State };
}

/** The role handle the "from" side binds to ‹r›, or undefined if it doesn't match. "" means matched with no role. */
export function matchFrom(pattern: StatusPattern, current: Status | undefined): string | undefined {
  if (pattern.kind === "none") return current === undefined ? "" : undefined;
  if (current === undefined) return undefined;
  if (pattern.kind === "any") return current.kind === "role" ? current.handle : "";
  if (pattern.kind === "fixed") return current.kind === "fixed" && current.name === pattern.name ? "" : undefined;
  if (current.kind !== "role" || current.state !== pattern.state) return undefined;
  if ("handle" in pattern.role && pattern.role.handle !== current.handle) return undefined;
  return current.handle;
}

export interface Bindings {
  readonly r: string;
  readonly next: readonly string[];
  readonly any: readonly string[];
  /** Roles of the gated stages before ‹r›'s stage. */
  readonly gate: readonly string[];
}

/** Whether the "to" side matches the target status, given what the "from" side bound. */
export function matchTo(pattern: StatusPattern, target: Status, bindings: Bindings): boolean {
  if (pattern.kind === "none" || pattern.kind === "any") return false;
  if (pattern.kind === "fixed") return target.kind === "fixed" && target.name === pattern.name;
  if (target.kind !== "role" || target.state !== pattern.state) return false;
  return roleMatches(pattern.role, target.handle, bindings);
}

function roleMatches(role: RoleRef, handle: string, bindings: Bindings): boolean {
  if ("handle" in role) return role.handle === handle;
  if (role.variable === "r" || role.variable === "gated") return bindings.r !== "" && bindings.r === handle;
  return bindings[role.variable].includes(handle);
}
