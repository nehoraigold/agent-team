/** Fills each {name} in a catalog text. Throws the error that missing returns for a name with no value. */
export function fillPlaceholders(
  text: string,
  values: Readonly<Record<string, string>>,
  missing: (placeholder: string) => Error,
): string {
  return text.replace(/\{(\w+)\}/g, (placeholder, key: string) => {
    const value = values[key];
    if (value === undefined) throw missing(placeholder);
    return value;
  });
}
