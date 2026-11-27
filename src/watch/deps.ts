import { extname } from "node:path";
import { CONFIG_FILE, type ProjectConfig } from "../project/config.ts";
import { ProjectRefs } from "../project/refs.ts";
import { readTree, type ModuleNode } from "../project/tree.ts";
import { modulePath } from "../runtime/protocol.ts";

/** Which modules use which project files, read from source without a browser. */
export type DepIndex = {
  /** Every module in the watched tree, parents before children, each once. */
  modules: string[];
  /** Project-relative file → the modules that load it, directly or through imports. */
  users: Map<string, Set<string>>;
  /** `reel.json`, the shared stylesheets and what they import: a change reloads everything. */
  global: Set<string>;
};

/** What a batch of changed files means for the open viewer and the checks. */
export type Affected = { reload: true } | { reload: false; modules: string[] };

const prefix = (path: string): string => (path === "" ? "" : `${path}/`);

// A file no module names (a URL built at run time) still belongs to the
// module whose directory holds it, if it looks like an asset; editor swap
// and backup files do not.
const ASSET = new Set(
  (
    ".js .mjs .css .json .svg .png .jpg .jpeg .gif .webp .avif " +
    ".woff .woff2 .ttf .otf .mp3 .wav .ogg .m4a .mp4 .webm .mov"
  ).split(" "),
);

/**
 * Reads the module tree below `watched` and, per module, every file its
 * `scene.html` and `scene.js` reach (`ProjectRefs`, which `reel diff`
 * shares). A `<reel-scene>` whose module is missing makes its parent the
 * user of the missing `scene.html` and `scene.js`, so creating them
 * re-mounts the parent.
 */
export async function buildIndex(
  projectRoot: string,
  config: ProjectConfig,
  watched: string,
): Promise<DepIndex> {
  const reader = new ProjectRefs(projectRoot);
  const { root } = await readTree(projectRoot, watched);
  const nodes: ModuleNode[] = [];
  const seen = new Set<string>();
  const visit = (node: ModuleNode) => {
    if (seen.has(node.path)) return;
    seen.add(node.path);
    nodes.push(node);
    node.children.forEach(visit);
  };
  if (root !== undefined) visit(root);
  const users = new Map<string, Set<string>>();
  const use = (file: string, module: string) => {
    const set = users.get(file) ?? new Set();
    set.add(module);
    users.set(file, set);
  };
  await Promise.all(
    nodes.map(async (node) => {
      for (const file of await reader.closure([
        `${prefix(node.path)}scene.html`,
        `${prefix(node.path)}scene.js`,
      ])) {
        use(file, node.path);
      }
      const present = new Set(node.children.map((child) => child.path));
      for (const scene of node.markup.scenes) {
        const child = scene.src === null ? undefined : modulePath(node.path, scene.src);
        if (child === undefined || present.has(child)) continue;
        use(`${prefix(child)}scene.html`, node.path);
        use(`${prefix(child)}scene.js`, node.path);
      }
    }),
  );
  // Without its scene.html the watched module is not in the tree, but it
  // stays watched: restoring the file must re-mount and re-check it.
  if (root === undefined) {
    use(`${prefix(watched)}scene.html`, watched);
    use(`${prefix(watched)}scene.js`, watched);
  }
  const global = await reader.closure(config.shared);
  global.add(CONFIG_FILE);
  const modules = nodes.map((node) => node.path);
  return { modules: modules.includes(watched) ? modules : [watched, ...modules], users, global };
}

/** The modules a batch of changed project-relative files touches. */
export function affected(index: DepIndex, files: Iterable<string>): Affected {
  const modules = new Set<string>();
  for (const file of files) {
    if (index.global.has(file)) return { reload: true };
    const users = index.users.get(file);
    if (users !== undefined) {
      for (const user of users) modules.add(user);
      continue;
    }
    if (!ASSET.has(extname(file).toLowerCase())) continue;
    const owner = index.modules
      .filter((module) => module !== "" && file.startsWith(`${module}/`))
      .sort((a, b) => b.length - a.length)[0];
    if (owner !== undefined) modules.add(owner);
  }
  return { reload: false, modules: index.modules.filter((module) => modules.has(module)) };
}
