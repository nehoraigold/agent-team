import type { Catalog, Role, Stage } from "../catalog/catalog.ts";
import type { GateMode, TeamConfig } from "../config/team-config.ts";

/** What every repo protects: only the platform engineer changes these (CONTRACT.md §7). */
export const ALWAYS_PROTECTED: readonly string[] = [".github/", ".claude/"];

export class CatalogError extends Error {}

/** The catalog as one calling repo uses it: only its active stages and roles. */
export class Team {
  readonly catalog: Catalog;
  readonly config: TeamConfig;
  readonly stages: readonly Stage[];

  constructor(catalog: Catalog, config: TeamConfig) {
    this.catalog = catalog;
    this.config = config;
    this.stages = catalog.stages.filter((stage) => !stage.optional || this.isSwitchedOn(stage.id));
  }

  /** Roles that hold issues: each active stage's role, in pipeline order. */
  get stageRoles(): readonly Role[] {
    return this.stages.map((stage) => this.roleOf(stage));
  }

  get reviewers(): readonly Role[] {
    return this.catalog.roles.filter(
      (role) => role.reviews !== undefined && this.isActive(role) && this.isReviewOn(role),
    );
  }

  /** Paths agents may never change: .github/, .claude/ and the repo's config "protected-paths". */
  get protectedPaths(): readonly string[] {
    return [...ALWAYS_PROTECTED, ...(this.config["protected-paths"] ?? [])];
  }

  /** Roles that run in CI: every active role but a local one. */
  get ciRoles(): readonly Role[] {
    return this.catalog.roles.filter((role) => !role.local && this.isActive(role));
  }

  /** Tech debt issues the architect's weekly sweep may file: the repo's setting, or else the catalog's default. */
  get weeklyTechDebt(): number {
    return this.config.limits?.["weekly-tech-debt"] ?? this.catalog.limits.weeklyTechDebt;
  }

  /** Stages the owner signs off, whether always or because the repo's config gates them. */
  get gatedStages(): readonly Stage[] {
    return this.stages.filter((stage) => this.gateMode(stage) !== "off");
  }

  gateMode(stage: Stage): GateMode {
    if (stage.gate === "always") return "always";
    if (stage.gate !== "config") return "off";
    return (this.config.gates as Record<string, GateMode> | undefined)?.[stage.id] ?? "off";
  }

  stageOf(handle: string): Stage | undefined {
    return this.stages.find((stage) => this.roleOf(stage).handle === handle);
  }

  stageById(id: string): Stage | undefined {
    return this.stages.find((stage) => stage.id === id);
  }

  /** The active stages before this one, in pipeline order. */
  stagesBefore(stage: Stage): readonly Stage[] {
    return this.stages.slice(0, this.stages.indexOf(stage));
  }

  roleOf(stage: Stage): Role {
    return this.role(stage.roleId);
  }

  role(id: string): Role {
    const role = this.catalog.roles.find((candidate) => candidate.id === id);
    if (!role) throw new CatalogError(`No role "${id}" in the catalog.`);
    return role;
  }

  /** How the comments of the role with this status handle start, such as "QA" for qa. */
  headerOf(handle: string): string {
    return this.catalog.roles.find((role) => role.handle === handle)!.header;
  }

  /** Handles of the roles a handoff from this handle's stage may go to. */
  nextHandles(handle: string): readonly string[] {
    const next = this.stageOf(handle)?.next ?? [];
    return this.stages.filter((stage) => next.includes(stage.id)).map((stage) => this.roleOf(stage).handle);
  }

  /** A role with a stage is active while that stage is on. A role with no stage always is. */
  private isActive({ id }: Role): boolean {
    const holds = ({ roleId }: Stage) => roleId === id;
    return this.stages.some(holds) || !this.catalog.stages.some(holds);
  }

  /** A review is on unless the config switches it off. The schema says which ones it may. */
  private isReviewOn({ id }: Role): boolean {
    return (this.config.reviews as Record<string, boolean> | undefined)?.[id] !== false;
  }

  private isSwitchedOn(stageId: string): boolean {
    return (this.config.stages as Record<string, boolean> | undefined)?.[stageId] === true;
  }
}
