// Which modules an edit touches. A module owns its scene.html and scene.js
// and every project file they reach by reference; reel.json and the shared
// stylesheets (with what they reach) belong to every module.
import { CONFIG_FILE } from "../project/config.ts";
import { ProjectRefs } from "../project/refs.ts";

export type Edits = {
  /** Changed files that touch every module: reel.json, shared stylesheets and what they use. */
  everywhere: string[];
  /** Per module path, the changed files it uses. */
  modules: Map<string, string[]>;
};

export function isEdited(edits: Edits, module: string): boolean {
  return edits.everywhere.length > 0 || edits.modules.has(module);
}

/**
 * Maps `changed` (project-relative paths) onto `modules` (module paths, `""`
 * for the root). References are read by `ProjectRefs` (`src/project/refs.ts`),
 * which `reel watch` shares; every string a script spells out counts, so a
 * string that happens to name a file over-attributes, which only makes a
 * change expected. A changed file nothing references belongs to the deepest
 * module directory holding it, other than the root's, which holds every
 * file; one outside them touches nothing.
 */
export async function editedModules(
  projectRoot: string,
  shared: string[],
  modules: string[],
  changed: string[],
): Promise<Edits> {
  const refs = new ProjectRefs(projectRoot);
  const sharedUses = await refs.closure(shared);
  const everywhere = changed.filter((file) => file === CONFIG_FILE || sharedUses.has(file));
  const attributed = new Set(everywhere);
  const own = await Promise.all(
    modules.map(async (module) => {
      const dir = module === "" ? "" : `${module}/`;
      const uses = await refs.closure([`${dir}scene.html`, `${dir}scene.js`]);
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
