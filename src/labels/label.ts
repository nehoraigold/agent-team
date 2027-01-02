/** A repo label as GitHub stores it. Colors are hex without "#". */
export interface Label {
  readonly name: string;
  readonly color: string;
  readonly description: string;
  /** The label's old name, which label sync renames to this one. Not stored on GitHub. */
  readonly formerly?: string;
}
