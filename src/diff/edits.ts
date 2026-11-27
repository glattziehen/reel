// Which modules an edit touches. A module owns its scene.html and scene.js
// and every project file they reach by reference; reel.json and the shared
// stylesheets (with what they reach) belong to every module.
import { readFile } from "node:fs/promises";
import { posix } from "node:path";
import { CONFIG_FILE } from "../project/config.ts";

export type Edits = {
  /** Changed files that touch every module: reel.json, shared stylesheets and what they use. */
  everywhere: string[];
  /** Per module path, the changed files it uses. */
  modules: Map<string, string[]>;
};

export function isEdited(edits: Edits, module: string): boolean {
  return edits.everywhere.length > 0 || edits.modules.has(module);
}

/** Files whose text is scanned for references to other project files. */
const SOURCE = /\.(html|js|mjs|css|svg)$/i;

/**
 * Maps `changed` (project-relative paths) onto `modules` (module paths, `""`
 * for the root). References are found by a scan for quoted strings and
 * `url()`s in HTML, JS, CSS and SVG that name a project file, relative to the
 * file or, with a leading `/`, to the project root; JS and CSS files found are
 * scanned in turn. A string that happens to name a file over-attributes,
 * which only makes a change expected. A changed file nothing references
 * belongs to the deepest module directory holding it, other than the root's,
 * which holds every file; one outside them touches nothing.
 */
export async function editedModules(
  projectRoot: string,
  shared: string[],
  modules: string[],
  changed: string[],
): Promise<Edits> {
  const references = new Map<string, Promise<string[]>>();
  const reach = async (starts: string[]): Promise<Set<string>> => {
    const seen = new Set<string>();
    const queue = [...starts];
    while (queue.length > 0) {
      const file = queue.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      if (!SOURCE.test(file)) continue;
      let found = references.get(file);
      if (found === undefined) {
        found = referencesOf(projectRoot, file);
        references.set(file, found);
      }
      queue.push(...(await found));
    }
    return seen;
  };

  const sharedUses = await reach(shared);
  const everywhere = changed.filter((file) => file === CONFIG_FILE || sharedUses.has(file));
  const attributed = new Set(everywhere);
  const own = await Promise.all(
    modules.map(async (module) => {
      const dir = module === "" ? "" : `${module}/`;
      const uses = await reach([`${dir}scene.html`, `${dir}scene.js`]);
      return changed.filter((file) => uses.has(file));
    }),
  );
  const result = new Map<string, string[]>();
  modules.forEach((module, i) => {
    for (const file of own[i]!) attributed.add(file);
    if (own[i]!.length > 0) result.set(module, own[i]!);
  });
  const byDepth = modules.filter((module) => module !== "").sort((a, b) => b.length - a.length);
  for (const file of changed) {
    if (attributed.has(file)) continue;
    const owner = byDepth.find((module) => file.startsWith(`${module}/`));
    if (owner !== undefined) result.set(owner, [...(result.get(owner) ?? []), file]);
  }
  return { everywhere, modules: result };
}

/** Project paths named in the text of `file`; empty when it cannot be read. */
async function referencesOf(projectRoot: string, file: string): Promise<string[]> {
  const text = await readFile(posix.join(projectRoot, file), "utf8").catch(() => undefined);
  if (text === undefined) return [];
  const dir = posix.dirname(file);
  const candidates: string[] = [];
  for (const match of text.matchAll(/(["'`])((?:(?!\1)[^\\\n])*)\1/g)) {
    const value = match[2]!;
    candidates.push(value);
    // srcset and similar lists name several files in one attribute.
    if (/[\s,]/.test(value)) candidates.push(...value.split(/[\s,]+/));
  }
  for (const match of text.matchAll(/url\(\s*([^"')\s][^)\s]*)\s*\)/g)) candidates.push(match[1]!);
  const paths = new Set<string>();
  for (const candidate of candidates) {
    const path = projectPath(dir, candidate);
    if (path !== undefined) paths.add(path);
  }
  return [...paths];
}

/** The project path `reference` names from a file in `dir`, if it is a plain path inside the project. */
function projectPath(dir: string, reference: string): string | undefined {
  if (reference === "" || reference.includes("${")) return undefined;
  // URLs with a scheme (http:, data:), protocol-relative URLs and fragments name no project file.
  if (/^[a-z][a-z0-9+.-]*:/i.test(reference) || reference.startsWith("//")) return undefined;
  const path = reference.replace(/[?#].*$/, "");
  if (path === "") return undefined;
  const joined = path.startsWith("/") ? posix.normalize(path.slice(1)) : posix.join(dir, path);
  if (joined === ".." || joined.startsWith("../") || posix.isAbsolute(joined)) return undefined;
  return joined;
}
