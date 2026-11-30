import { stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, posix, resolve } from "node:path";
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
  if (ref.what === "@import" && !/^\.{0,2}\//.test(url) && resolvesToPackage(root, path)) {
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

function resolvesToPackage(root: string, specifier: string): boolean {
  try {
    createRequire(join(resolve(root), "package.json")).resolve(specifier);
    return true;
  } catch {
    return false;
  }
}
