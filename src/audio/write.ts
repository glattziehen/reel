import { lstat, mkdir, readFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { createFile, replaceFile } from "../project/files.ts";

// Check the entire batch before changing any imports. Each rename is atomic.
export async function writeAnalyses(
  dir: string,
  files: string[],
  results: { json: unknown }[],
): Promise<string[]> {
  const paths = files.map((file) => join(dir, basename(file, extname(file)) + ".json"));
  if (new Set(paths).size !== paths.length) throw new Error("duplicate output filenames");
  const writes = [];
  for (const [i, target] of paths.entries()) {
    const info = await lstat(target).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
      return undefined;
    });
    if (info) {
      if (!info.isFile()) throw new Error(target + " is not a regular file");
      const previous = JSON.parse(await readFile(target, "utf8"));
      if (!Array.isArray(previous?.beats) || typeof previous.duration !== "number")
        throw new Error(target + " is not an audio analysis");
    }
    const content = JSON.stringify(results[i]!.json, null, 2) + "\n";
    writes.push(() => (info ? replaceFile(target, content) : createFile(target, content)));
  }
  await mkdir(dir, { recursive: true });
  for (const save of writes) await save();
  return paths;
}
