import { existsSync } from "node:fs";
import { lstat, mkdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

/** The video every command renders, relative to the project root. */
export const VIDEO_FILE = "src/video.tsx";

/**
 * The project around `dir`: the nearest directory whose `package.json` lists
 * `reel` in `dependencies` or `devDependencies`. Returns its absolute path.
 */
export async function locateProject(dir: string): Promise<string> {
  const start = resolve(dir);
  for (let root = start; ; root = dirname(root)) {
    if (await dependsOnReel(join(root, "package.json"))) return root;
    if (dirname(root) === root) {
      throw new Error(
        `${start} is not inside a reel project: no package.json that depends on reel; run \`reel init\` first`,
      );
    }
  }
}

/** As `locateProject`, and the project must have its video. */
export async function locateVideo(dir: string): Promise<string> {
  const root = await locateProject(dir);
  if (!existsSync(join(root, VIDEO_FILE))) {
    throw new Error(`${root} has no ${VIDEO_FILE}: the video is its default export`);
  }
  return root;
}

/** Whether the `package.json` at `path` lists reel; false when there is none. */
export async function dependsOnReel(path: string): Promise<boolean> {
  const text = await readFile(path, "utf8").catch(() => undefined);
  if (text === undefined) return false;
  let manifest: unknown;
  try {
    manifest = JSON.parse(text);
  } catch {
    throw new Error(`${path} is not valid JSON`);
  }
  const { dependencies, devDependencies } = (manifest ?? {}) as Record<string, unknown>;
  return [dependencies, devDependencies].some(
    (deps) => typeof deps === "object" && deps !== null && Object.hasOwn(deps, "reel"),
  );
}

/**
 * The directory `path` (project-relative) inside the project, created as
 * needed, with every component a real directory: a symlink there could send
 * a render's output out of the project.
 */
export async function realDirectory(root: string, path: string): Promise<string> {
  let dir = root;
  for (const part of path.split("/")) {
    dir = join(dir, part);
    const info = await lstat(dir).catch(() => undefined);
    if (info === undefined) await mkdir(dir).catch(() => {});
    const made = await lstat(dir);
    if (made.isSymbolicLink() || !made.isDirectory()) {
      throw new Error(`${path} must be a directory in the project, not a link`);
    }
  }
  return dir;
}
