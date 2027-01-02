/** The diagrams in WORKFLOW.md that show status moves. */
export const STATUS_DIAGRAMS = ["stage", "asking", "recovery"] as const;

export type StatusDiagram = (typeof STATUS_DIAGRAMS)[number];
