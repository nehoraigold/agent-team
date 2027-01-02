import { readFile } from "node:fs/promises";
import { parse } from "yaml";
import type { ReviewCases } from "./replay.ts";

export async function loadCases(path: string): Promise<ReviewCases> {
  return parse(await readFile(path, "utf8")) as ReviewCases;
}
