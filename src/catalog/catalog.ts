export interface Role {
  readonly id: string;
  readonly handle: string;
  readonly title: string;
  readonly reviews: boolean;
  readonly routine?: string;
}

export interface Stage {
  readonly id: string;
  readonly roleId: string;
  readonly doing: string;
  readonly next: readonly string[];
  readonly optional: boolean;
  readonly gate?: "always" | "config";
}

export type Actor = "engine" | "agent" | "resume" | "owner" | "platform";

export interface TransitionRule {
  readonly from: string;
  readonly to: string;
  readonly by: readonly (Actor | "any")[];
}

export interface LabelStyle {
  readonly color: string;
  readonly description: string;
}

export interface ValueGroup {
  readonly color: string;
  readonly values: Readonly<Record<string, string>>;
}

export interface LabelStyles {
  readonly statuses: Readonly<Record<string, LabelStyle>>;
  readonly fixedStatuses: Readonly<Record<string, LabelStyle>>;
  readonly priorities: Readonly<Record<string, LabelStyle>>;
  readonly types: ValueGroup;
  readonly areas: ValueGroup;
  readonly gates: ValueGroup;
  readonly reviews: ValueGroup & { readonly approved: string };
}

/** Everything agent-team defines about the team, independent of any calling repo. */
export interface Catalog {
  readonly roles: readonly Role[];
  readonly stages: readonly Stage[];
  readonly transitions: readonly TransitionRule[];
  readonly labels: LabelStyles;
}
