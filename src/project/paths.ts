import { existsSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";

/** A directory files are served or read from: its path as given and with symlinks resolved. */
export type Root = { path: string; real: string };

export async function rootAt(path: string): Promise<Root> {
  return { path, real: await realpath(path) };
}

/** Whether `file` is `dir` or lies inside it. */
export function isInside(dir: string, file: string): boolean {
  return file === dir || file.startsWith(dir + sep);
}

/**
 * Where `path` (relative to `root`, `/`-separated) lives: `"missing"` when
 * nothing is there, `"outside"` when it leaves the root lexically or through a
 * symlink, else its real path. Every reader of project files uses this, so the
 * server, the static tree and `reel add` agree on what is in the project.
 */
export async function locateInside(
  root: Root,
  path: string,
): Promise<{ real: string } | "missing" | "outside"> {
  const file = resolve(root.path, `.${path.startsWith("/") ? path : `/${path}`}`);
  if (!isInside(root.path, file)) return "outside";
  const real = await realpath(file).catch(() => undefined);
  if (real === undefined) return "missing";
  return isInside(root.real, real) ? { real } : "outside";
}

/** As `locateInside`, but anything other than a regular file is `"missing"`, as the server answers 404 for it. */
export async function locateFile(root: Root, path: string): ReturnType<typeof locateInside> {
  const located = await locateInside(root, path);
  if (typeof located === "string") return located;
  const info = await stat(located.real).catch(() => undefined);
  return info?.isFile() ? located : "missing";
}

/**
 * Whether the absolute `path`, which need not exist yet, would be inside
 * `root`: its nearest existing ancestor must lie inside after symlinks.
 */
export async function wouldBeInside(root: Root, path: string): Promise<boolean> {
  let existing = resolve(path);
  if (!isInside(root.path, existing)) return false;
  while (!existsSync(existing)) existing = dirname(existing);
  return isInside(root.real, await realpath(existing));
}
