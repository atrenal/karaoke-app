// Small file-system reads for the video cache that tolerate files vanishing.
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

export function listDir(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** A file can vanish between listing and stat (a clear, a prune). */
export function statOrNull(path: string) {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}

export function folderBytes(dir: string, depth: number): number {
  let total = 0;
  for (const name of listDir(dir)) {
    const stat = statOrNull(join(dir, name));
    if (stat?.isDirectory() && depth > 1)
      total += folderBytes(join(dir, name), depth - 1);
    else if (stat?.isFile()) total += stat.size;
  }
  return total;
}
