import { fileURLToPath } from "node:url";

/** agent-team's own folder, at the pinned commit: where the catalog, schema, roles and WORKFLOW.md live. */
export const ROOT = fileURLToPath(new URL("..", import.meta.url));
