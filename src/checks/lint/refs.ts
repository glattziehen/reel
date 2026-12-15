import { readFileSync, statSync } from "node:fs";
import { stat } from "node:fs/promises";
import { dirname, join, posix, resolve } from "node:path";
import { finding, type Finding } from "../findings.ts";

/** A URL written in a project file, as an import, a JSX attribute or CSS names it. */
export type Ref = {
  url: string;
  /** Where it is written: a project-relative path, and the line. */
  file: string;
  line: number;
  /** What holds it, for messages: `<img src>`, `url()`, `import`. */
  what: string;
  /**
   * What a relative URL resolves against: the file it is written in (an
   * import, CSS, which the bundler resolves), or the page (a JSX attribute,
   * which the browser resolves against the page's `<base href="/">`).
   */
  from: "file" | "page";
};

/** Code a relative import names without an extension, or with one TypeScript resolves: the type check reports a missing one. */
const CODE = /(^|\/)[^./]+$|\.(m|c)?(t|j)sx?$/;

/**
 * `external_url` for a URL on the network, `missing_file` for a project
 * path with nothing there; `undefined` when it is fine. A root-relative URL,
 * and any URL the page resolves, names a file in `public/`, or else in the
 * project, as the bundler serves them.
 */
export async function checkRef(root: string, ref: Ref): Promise<Finding | undefined> {
  const url = ref.url.trim();
  const at = { file: ref.file, line: ref.line };
  if (/^(https?:)?\/\//i.test(url)) {
    return finding("external_url", {
      ...at,
      message: `${ref.what} loads ${url} from the network, which reel blocks`,
      fix: "download the file into the project (public/, or next to the file that uses it) and reference it there",
    });
  }
  // Fragments point into the same document; data:, blob: and the like load nothing from disk.
  if (url === "" || url.startsWith("#") || /^[a-z][a-z0-9+.-]*:/i.test(url)) return undefined;
  let path = url.replace(/[?#].*$/s, "");
  try {
    path = decodeURIComponent(path);
  } catch {
    // An invalid escape stays as written; the file will not be found either way.
  }
  if (ref.what === "import" && CODE.test(path)) return undefined;
  if (ref.from === "page") path = posix.join("/", path);
  const candidates = path.startsWith("/")
    ? [join(root, "public", path), join(root, path)]
    : [join(root, posix.dirname(ref.file), path)];
  for (const candidate of candidates) {
    if ((await stat(candidate).catch(() => undefined))?.isFile()) return undefined;
  }
  // Vite resolves a bare `@import "theme"` that names no file to a package's CSS.
  if (ref.what === "@import" && !/^\.{0,2}\//.test(url) && packageFile(root, path) !== undefined) {
    return undefined;
  }
  return finding("missing_file", {
    ...at,
    message: `${ref.what} ${url} is not a file in the project`,
    fix: path.startsWith("/")
      ? `put the file at public${path}, or fix the path`
      : `fix the path, relative to ${ref.file}, or add the file`,
  });
}

/** Export conditions tried in order, as Vite resolves a stylesheet or a module. */
const CONDITIONS = ["style", "import", "module", "default", "require"];

/**
 * The file a package specifier (`@fontsource/inter`, `theme/dark.css`)
 * names, found as Vite finds it: in the nearest `node_modules` up from
 * `root`, through `exports` under the conditions above, else the `style`,
 * `module` or `main` field, or the subpath as a file. `undefined` when
 * there is none.
 */
export function packageFile(root: string, specifier: string): string | undefined {
  const match = /^((?:@[^/]+\/)?[^/]+)(?:\/(.*))?$/.exec(specifier);
  if (match === null) return undefined;
  const [, name, subpath] = match;
  for (let dir = resolve(root); ; dir = dirname(dir)) {
    const pkg = join(dir, "node_modules", name!);
    const manifest = readJson(join(pkg, "package.json"));
    if (manifest !== undefined) return entry(pkg, manifest, subpath);
    if (dirname(dir) === dir) return undefined;
  }
}

function entry(pkg: string, manifest: Record<string, unknown>, subpath: string | undefined) {
  const exported = manifest["exports"];
  if (exported !== undefined && exported !== null) {
    const key = subpath === undefined ? "." : `./${subpath}`;
    const map =
      typeof exported === "object" &&
      !Array.isArray(exported) &&
      Object.keys(exported).some((one) => one.startsWith("."))
        ? (exported as Record<string, unknown>)[key]
        : key === "."
          ? exported
          : undefined;
    const target = conditional(map) ?? patterned(exported, key);
    return target === undefined ? undefined : existing(join(pkg, target));
  }
  if (subpath !== undefined) return existing(join(pkg, subpath));
  for (const field of ["style", "module", "main"]) {
    const value = manifest[field];
    if (typeof value === "string") return existing(join(pkg, value));
  }
  return existing(join(pkg, "index.js"));
}

/** A subpath pattern export: `"./*.css": "./dist/*.css"` maps `./captions.css`. */
function patterned(exported: unknown, key: string): string | undefined {
  if (typeof exported !== "object" || exported === null || Array.isArray(exported))
    return undefined;
  // Node tries the most specific pattern first: the longer part before `*`,
  // then the longer key. Fontsource maps both `./*` and `./*.css`, and
  // `full.css` must take the second.
  const patterns = Object.entries(exported)
    .filter(([pattern]) => pattern.includes("*"))
    .sort(([a], [b]) => b.indexOf("*") - a.indexOf("*") || b.length - a.length);
  for (const [pattern, value] of patterns) {
    const star = pattern.indexOf("*");
    const prefix = pattern.slice(0, star);
    const suffix = pattern.slice(star + 1);
    if (!key.startsWith(prefix) || !key.endsWith(suffix) || key.length < pattern.length - 1) {
      continue;
    }
    const target = conditional(value);
    const middle = key.slice(prefix.length, key.length - suffix.length);
    if (target !== undefined) return target.replaceAll("*", middle);
  }
  return undefined;
}

function conditional(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    for (const one of value) {
      const found = conditional(one);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (typeof value !== "object" || value === null) return undefined;
  for (const condition of CONDITIONS) {
    const found = conditional((value as Record<string, unknown>)[condition]);
    if (found !== undefined) return found;
  }
  return undefined;
}

function existing(path: string): string | undefined {
  return statSync(path, { throwIfNoEntry: false })?.isFile() ? path : undefined;
}

function readJson(path: string): Record<string, unknown> | undefined {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}
