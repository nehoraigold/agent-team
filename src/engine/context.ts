import type { GitHub } from "../github/github.ts";
import type { StatusVocabulary } from "../status/status-vocabulary.ts";
import type { Team } from "../team/team.ts";

/** Changes an issue's status through set-status, as one fixed actor. */
export interface StatusWriter {
  set(issue: number, status: string): Promise<void>;
}

/** What every engine use case works with. */
export interface EngineContext {
  readonly team: Team;
  readonly github: GitHub;
  readonly vocabulary: StatusVocabulary;
  /** Writes as the engine. */
  readonly statuses: StatusWriter;
  /** The calling repo's owner login. */
  readonly owner: string;
  readonly log: (line: string) => void;
}
