// URLs the server and the page agree on. This file has no imports and no
// side effects, so the CLI bundle can import it without pulling in the runtime.

/** The page that boots the runtime on the module. */
export const PAGE_PATH = "/__reel/page";

/** Prefix of the built runtime files. */
export const RUNTIME_PREFIX = "/__reel/runtime/";

/**
 * A `<style>` of the module in this directory, by `id`, the SHA-1 of its
 * text in hex. The page computes the id itself; the server finds the style
 * by reading that directory's `scene.html`, once per server.
 * Linked from the module's own directory, its url() and @import resolve
 * against that directory natively, which a <style> element in a shadow root
 * cannot do: a shadow root has no base URL of its own.
 */
export const styleFileName = (id: string): string => `.reel-style-${id}.css`;

/** Matches a `styleFileName` at the end of a URL path; group 1 is the id. */
export const STYLE_FILE = /\/\.reel-style-([0-9a-f]{40})\.css$/;

/**
 * The project-relative directory of the module a `<reel-scene src>` names,
 * `/`-separated and without a trailing slash, `""` for the project root;
 * `undefined` when `src` is empty or leaves the project. `src` is a path
 * relative to the parent module, or to the project root when it starts with
 * `/`.
 */
export function modulePath(parent: string, src: string): string | undefined {
  if (src.trim() === "") return undefined;
  const segments = src.startsWith("/") ? [] : parent.split("/").filter((part) => part !== "");
  for (const part of src.split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") segments.push(part);
    else if (segments.pop() === undefined) return undefined;
  }
  return segments.join("/");
}

/** The URL path of a module directory, each segment encoded so `#` or `?` in a name stay part of the path. */
export function moduleUrlPath(path: string): string {
  return path === "" ? "/" : `/${path.split("/").map(encodeURIComponent).join("/")}/`;
}

/**
 * The viewer re-mounts a changed module from `/__reel/v/<version>/<path>/`,
 * which the server serves as `/<path>/`. Every URL the module loads is then
 * new, so the browser's module map and stylesheet cache cannot hand back the
 * old `scene.js`, an imported helper or a stylesheet. Group 0 is the prefix.
 */
export const VERSION_PREFIX = /^\/__reel\/v\/\d+(?=\/)/;

/** `moduleUrlPath`, under `VERSION_PREFIX` when `version` is above 0. */
export function versionedUrlPath(path: string, version: number): string {
  return version > 0 ? `/__reel/v/${version}${moduleUrlPath(path)}` : moduleUrlPath(path);
}

/** The viewer's page, scripts and styles. */
export const VIEWER_PREFIX = "/__reel/viewer/";

/** The viewer's WebSocket. */
export const SOCKET_PATH = "/__reel/socket";

/** `POST { module }` renders a draft of the module and answers `{ url }` or `{ error }`. */
export const RENDER_PATH = "/__reel/render";
