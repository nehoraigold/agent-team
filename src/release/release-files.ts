const FILES = ["CHANGELOG.md", "README.md", "CONTRACT.md"];

/**
 * Whether a release PR may change the file. WORKFLOW.md, CLAUDE.md, roles/, catalog/, schema/ and templates/ are
 * left out: they're text too, but they change what agents or calling repos do.
 */
export const isReleaseFile = (path: string): boolean => FILES.includes(path) || path.startsWith("docs/");
