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

const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
  version: string;
  devDependencies: { gsap: string };
};

export const reelVersion: string = manifest.version;

/** The GSAP version bundled into the runtime; package.json pins it exactly. */
export const gsapVersion: string = manifest.devDependencies.gsap;

/** The built CLI, which the viewer runs for draft renders. */
export const cliPath = join(root, "dist", "cli", "reel.js");

/** The built viewer, served by `reel watch`. */
export const viewerDir = join(root, "dist", "viewer");
