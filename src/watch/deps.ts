import { readFile } from "node:fs/promises";
import { extname, posix } from "node:path";
import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import { CONFIG_FILE, type ProjectConfig } from "../project/config.ts";
import { readTree, type ModuleNode } from "../project/tree.ts";
import { modulePath } from "../runtime/protocol.ts";

type Element = DefaultTreeAdapterTypes.Element;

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
 * Reads the module tree below `watched` and, per module, the files its
 * `scene.html` and `scene.js` reference: attributes, `url()` and `@import`
 * in styles, and in scripts static and dynamic imports and
 * `new URL(…, import.meta.url)`, following imported scripts and stylesheets.
 * A `<reel-scene>` whose module is missing makes its parent the user of the
 * missing `scene.html` and `scene.js`, so creating them re-mounts the parent.
 */
export async function buildIndex(
  projectRoot: string,
  config: ProjectConfig,
  watched: string,
): Promise<DepIndex> {
  const reader = new Reader(projectRoot);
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
  if (root === undefined) {
    use(`${prefix(watched)}scene.html`, watched);
    use(`${prefix(watched)}scene.js`, watched);
  }
  const global = await reader.closure(config.shared);
  global.add(CONFIG_FILE);
  return { modules: nodes.map((node) => node.path), users, global };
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

/** Reads project files and the references in them, each file once. */
class Reader {
  private readonly refs = new Map<string, Promise<string[]>>();

  constructor(private readonly projectRoot: string) {}

  /** The files and everything they reference, transitively. */
  async closure(files: string[]): Promise<Set<string>> {
    const found = new Set<string>();
    const walk = async (file: string): Promise<void> => {
      if (found.has(file)) return;
      found.add(file);
      await Promise.all((await this.references(file)).map(walk));
    };
    await Promise.all(files.map(walk));
    return found;
  }

  private references(file: string): Promise<string[]> {
    let refs = this.refs.get(file);
    if (refs === undefined) {
      refs = this.read(file);
      this.refs.set(file, refs);
    }
    return refs;
  }

  private async read(file: string): Promise<string[]> {
    const kind = extname(file).toLowerCase();
    if (![".html", ".css", ".js", ".mjs"].includes(kind)) return [];
    // A missing file has no references; it is still in the closure, so
    // creating it counts as a change to its users.
    const text = await readFile(posix.join(this.projectRoot, file), "utf8").catch(() => "");
    const specifiers =
      kind === ".html" ? htmlRefs(text) : kind === ".css" ? cssRefs(text) : scriptRefs(text);
    return specifiers.flatMap((specifier) => {
      const resolved = resolveRef(posix.dirname(file), specifier);
      return resolved === undefined ? [] : [resolved];
    });
  }
}

/** A project-relative path for a reference from directory `dir`; `undefined` for other origins, fragments and data. */
function resolveRef(dir: string, specifier: string): string | undefined {
  const bare = specifier.trim().replace(/[?#].*$/, "");
  if (bare === "" || /^[a-z][a-z\d+.-]*:/i.test(bare) || bare.startsWith("//")) return undefined;
  let decoded: string;
  try {
    decoded = decodeURIComponent(bare);
  } catch {
    return undefined;
  }
  const path = modulePath(decoded.startsWith("/") ? "" : dir === "." ? "" : dir, decoded);
  return path === "" ? undefined : path;
}

const URL_ATTRIBUTES = new Set(["src", "href", "poster", "data", "xlink:href"]);

function htmlRefs(html: string): string[] {
  const refs: string[] = [];
  const visit = (node: DefaultTreeAdapterTypes.Node) => {
    if (!("tagName" in node)) return;
    const element = node as Element;
    // Its `src` names a module, which the tree reads on its own.
    if (element.tagName === "reel-scene") return;
    for (const attribute of element.attrs) {
      const name = attribute.prefix ? `${attribute.prefix}:${attribute.name}` : attribute.name;
      if (URL_ATTRIBUTES.has(name)) refs.push(attribute.value);
      else if (name === "srcset") {
        for (const candidate of attribute.value.split(",")) {
          const url = candidate.trim().split(/\s+/)[0];
          if (url) refs.push(url);
        }
      } else if (name === "style") refs.push(...cssRefs(attribute.value));
    }
    if (element.tagName === "style") {
      for (const child of element.childNodes) {
        if ("value" in child) refs.push(...cssRefs(child.value));
      }
    }
    for (const child of element.childNodes) visit(child);
  };
  for (const node of parseFragment(html, { scriptingEnabled: false }).childNodes) visit(node);
  return refs;
}

function cssRefs(css: string): string[] {
  const refs: string[] = [];
  for (const match of css.matchAll(/url\(\s*(["']?)([^"')]+)\1\s*\)/g)) refs.push(match[2]!);
  for (const match of css.matchAll(/@import\s+(["'])([^"']+)\1/g)) refs.push(match[2]!);
  return refs;
}

function scriptRefs(js: string): string[] {
  const patterns = [
    /\b(?:import|export)\b[^"'`;]*?\bfrom\s*(["'])([^"']+)\1/g,
    /\bimport\s*(["'])([^"']+)\1/g,
    /\bimport\s*\(\s*(["'])([^"']+)\1\s*\)/g,
    /\bnew\s+URL\s*\(\s*(["'])([^"']+)\1\s*,\s*import\.meta\.url\s*\)/g,
  ];
  return patterns.flatMap((pattern) => [...js.matchAll(pattern)].map((match) => match[2]!));
}
