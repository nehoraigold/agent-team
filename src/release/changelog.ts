/** The text under each "## " heading of CHANGELOG.md, trimmed, by heading. */
export function changelogSections(text: string): ReadonlyMap<string, string> {
  const [, ...sections] = text.split(/^## /m);
  return new Map(
    sections.map((section) => {
      const [heading, ...body] = section.split("\n");
      return [heading!.trim(), body.join("\n").trim()];
    }),
  );
}
