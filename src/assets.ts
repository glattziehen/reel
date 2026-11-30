import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The installed package's root. Found by walking up from this file, so it is
 * the same whether the code runs bundled from `dist/cli/` or from `src/`.
 */
function findPackageRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  while (!existsSync(join(dir, "package.json"))) {
    const parent = dirname(dir);
    if (parent === dir) throw new Error("reel: cannot find its own package.json");
    dir = parent;
  }
  return dir;
}

export const packageRoot = findPackageRoot();

/** What `reel init` writes into a project. */
export const templatesDir = join(packageRoot, "templates");

/** The built CLI, which the viewer runs for draft renders. */
export const cliPath = join(packageRoot, "dist", "cli", "reel.js");

/** The built viewer, which `reel preview` serves. */
export const viewerDir = join(packageRoot, "dist", "viewer");
