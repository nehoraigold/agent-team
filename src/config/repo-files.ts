/** Files of the calling repo from a trusted place: its default branch, never a branch under review. */
export interface RepoFiles {
  /** The file's text, or undefined if the file doesn't exist there. */
  read(path: string): Promise<string | undefined>;
}
