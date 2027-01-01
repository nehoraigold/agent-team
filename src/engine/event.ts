/** The GitHub event that started the run: GITHUB_EVENT_NAME and the parsed GITHUB_EVENT_PATH. */
export interface GithubEvent {
  readonly name: string;
  readonly payload: Record<string, any>;
}
