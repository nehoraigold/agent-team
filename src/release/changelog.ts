export interface ChangelogSection {
  readonly heading: string;
  readonly body: string;
}

/** The text under each "## " heading of CHANGELOG.md, trimmed, in order. A list, so a repeated heading shows. */
export function changelogSections(text: string): readonly ChangelogSection[] {
  const [, ...sections] = text.split(/^## /m);
  return sections.map((section) => {
    const [heading, ...body] = section.split("\n");
    return { heading: heading!.trim(), body: body.join("\n").trim() };
  });
}
