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
