import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The installed package's root. Found by walking up from this file, so it is
 * the same whether the code runs bundled from `dist/cli/` or from `src/`.
 */
function packageRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  while (!existsSync(join(dir, "package.json"))) {
    const parent = dirname(dir);
    if (parent === dir) throw new Error("reel: cannot find its own package.json");
    dir = parent;
  }
  return dir;
}

const root = packageRoot();

/** Files `reel init` copies into a new project. */
export const templatesDir = join(root, "templates");

/** The bundled in-page runtime, built by `npm run build`. */
export const runtimeDir = join(root, "dist", "runtime");

export const reelVersion: string = (
  JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string }
).version;
