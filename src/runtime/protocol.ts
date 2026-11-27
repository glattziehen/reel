// URLs the server and the page agree on. This file has no imports and no
// side effects, so the CLI bundle can import it without pulling in the runtime.

/** The page that boots the runtime on the module. */
export const PAGE_PATH = "/__reel/page";

/** Prefix of the built runtime files. */
export const RUNTIME_PREFIX = "/__reel/runtime/";

/** POST a module's inline CSS here; the response body is its id. */
export const STYLE_PATH = "/__reel/style";

/**
 * The stored inline stylesheet `id`, served under this name in any directory.
 * Linked from the module's own directory, its url() and @import resolve
 * against that directory natively, which a <style> element in a shadow root
 * cannot do: a shadow root has no base URL of its own.
 */
export const styleFileName = (id: string): string => `.reel-style-${id}.css`;

/** Matches a `styleFileName` at the end of a URL path; group 1 is the id. */
export const STYLE_FILE = /\/\.reel-style-([0-9a-f]{40})\.css$/;

/**
 * The project-relative directory of the module a `<reel-scene src>` names,
 * `/`-separated and without a trailing slash; `undefined` when `src` names the
 * project root or leaves the project. `src` is a path relative to the parent module, or to
 * the project root when it starts with `/`. The runtime and the static tree
 * both use this, so they agree on every module's path.
 */
export function modulePath(parent: string, src: string): string | undefined {
  const segments = src.startsWith("/") ? [] : parent.split("/").filter((part) => part !== "");
  for (const part of src.split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") segments.push(part);
    else if (segments.pop() === undefined) return undefined;
  }
  return segments.length === 0 ? undefined : segments.join("/");
}

/** The URL path of a module directory, each segment encoded so `#` or `?` in a name stay part of the path. */
export function moduleUrlPath(path: string): string {
  return path === "" ? "/" : `/${path.split("/").map(encodeURIComponent).join("/")}/`;
}
