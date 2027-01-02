export interface Version {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}

/** Reads exactly "vX.Y.Z". Anything else, such as "v1" or "v1.0.0-rc1", isn't a version. */
export function parseVersion(text: string): Version | undefined {
  const match = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(text);
  return match ? { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) } : undefined;
}

export function isHigher(a: Version, b: Version): boolean {
  return (a.major - b.major || a.minor - b.minor || a.patch - b.patch) > 0;
}
