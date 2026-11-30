// The project file a medium's URL names, found as Vite serves it.
import { realpath, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { Finding } from "../checks/findings.ts";

/** A media file the page names: where it is, or why it cannot be read. */
export type Located =
  | { real: string; path: string }
  | { problem: "missing" | "outside"; path: string };

/**
 * The file behind URL path `src` (no leading `/`) in the project at `root`:
 * `public/<src>` when that exists, as Vite serves `public/` first, else
 * `<src>` from the root. `path` is project-relative, for messages. A file
 * whose real path leaves the project is `outside`, as the server refuses it.
 */
export async function locateMedia(root: string, src: string): Promise<Located> {
  const realRoot = await realpath(root);
  let outside: string | undefined;
  for (const path of [join("public", src), src]) {
    const file = join(root, path);
    if (!inside(root, file)) continue;
    const real = await realpath(file).catch(() => undefined);
    if (real === undefined || !(await stat(real)).isFile()) continue;
    if (inside(realRoot, real)) return { real, path: relative(root, file) };
    outside ??= relative(root, file);
  }
  return outside === undefined
    ? { problem: "missing", path: src }
    : { problem: "outside", path: outside };
}

function inside(dir: string, file: string): boolean {
  return file === dir || file.startsWith(dir + sep);
}

/** The finding for a file `locateMedia` could not find. */
export function missingMedia(
  what: string,
  located: Extract<Located, { problem: string }>,
  at: Pick<Finding, "file" | "line" | "clip">,
): Finding {
  return {
    code: "missing_file",
    severity: "error",
    ...at,
    message:
      located.problem === "missing"
        ? `${what} ${located.path} does not exist in the project`
        : `${what} ${located.path} lies outside the project through a symlink`,
    fix: "add the file inside the project, or fix the path: import it, or put it in public/ and use its path from there",
  };
}
