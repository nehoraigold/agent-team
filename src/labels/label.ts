/** A repo label as GitHub stores it. Colors are hex without "#". */
export interface Label {
  readonly name: string;
  readonly color: string;
  readonly description: string;
}
