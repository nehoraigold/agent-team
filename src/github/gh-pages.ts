import type { GhApi } from "./gh-cli.ts";

/** Every page of a paginated GET, as parsed JSON. --slurp wraps the pages in one array. */
export async function ghPages(gh: GhApi, path: string): Promise<any[]> {
  return JSON.parse(await gh([path, "--paginate", "--slurp"])) as any[];
}

/** Every item of a paginated GET whose pages are arrays. */
export async function ghList(gh: GhApi, path: string): Promise<any[]> {
  return (await ghPages(gh, path)).flat();
}

/**
 * Every item of a paginated GET, picked out and trimmed by a jq filter that prints one JSON object per item. It
 * keeps the output small: gh prints only what the filter keeps.
 */
export async function ghLines(gh: GhApi, path: string, jq: string): Promise<any[]> {
  const out = await gh([path, "--paginate", "--jq", jq]);
  return out
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line));
}

export async function ghJson(gh: GhApi, path: string): Promise<any> {
  return JSON.parse(await gh([path]));
}

/** A POST, PATCH, PUT or DELETE with an optional JSON body. */
export async function ghSend(gh: GhApi, method: string, path: string, body?: unknown): Promise<void> {
  if (body === undefined) await gh(["--method", method, path]);
  else await gh(["--method", method, path, "--input", "-"], JSON.stringify(body));
}
