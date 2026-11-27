import { gsap } from "gsap";
import { STYLE_PATH, styleFileName } from "./protocol.ts";
import { resolveMarkup } from "./resolve.ts";
import { seekable, type Seekable } from "./seek.ts";

// GSAP's default force3D "auto" writes translate3d() while a tween runs. That
// promotes the element to a compositor layer whose rasterization depends on
// earlier frames, so a frame would differ by the seek path that reached it.
gsap.config({ force3D: false });

/** Passed to a module's `build`. */
export type SceneContext = {
  /** The module's shadow root. */
  root: ShadowRoot;
  /** `gsap.utils.selector(root)`: queries scoped to the module. */
  q: (selector: string) => Element[];
  /** The runtime's bundled GSAP. */
  gsap: typeof gsap;
  /** Paused; the runtime seeks it unless `build` returns its own `seek`. */
  tl: gsap.core.Timeline;
  /** Seeded by the module path: the same sequence on every load. */
  random: () => number;
  width: number;
  height: number;
  fps: number;
};

/** Returned by `build` to replace `ctx.tl`, for canvas, Three.js or hand-written drawing. */
export type CustomSeek = { seek(t: number): void | Promise<void> };

/** The default export of `scene.js`. */
export type Scene = {
  duration: number;
  build(ctx: SceneContext): void | CustomSeek | Promise<void | CustomSeek>;
};

/** Project settings every module shares. */
export type Stage = {
  width: number;
  height: number;
  fps: number;
  /** URL paths of the project's shared stylesheets. */
  shared: string[];
};

/**
 * Mounts the module at `moduleUrl` (its directory, ending in `/`) into a
 * shadow root on `host`, builds it and returns its seekable. `path` is the
 * module's project-relative directory; it seeds `ctx.random`.
 */
export async function mountModule(
  host: HTMLElement,
  moduleUrl: URL,
  path: string,
  stage: Stage,
): Promise<Seekable> {
  const root = host.attachShadow({ mode: "open" });
  const [markup, exports] = await Promise.all([
    fetchText(new URL("scene.html", moduleUrl)),
    import(/* @vite-ignore */ new URL("scene.js", moduleUrl).href) as Promise<{
      default?: unknown;
    }>,
  ]);
  // Parse into an inert template first, so no asset starts loading from an unresolved URL.
  const template = document.createElement("template");
  template.innerHTML = markup;
  resolveMarkup(template.content, moduleUrl);
  await linkStyles(template.content, moduleUrl);
  // Shared styles come first, so the module's own styles override them.
  root.append(...stage.shared.map((path) => stylesheetLink(path)), template.content);
  // build() and the first capture must see every rule, including @imports.
  await Promise.all(
    [...root.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]')].map(loaded),
  );
  const scene = toScene(exports.default, path);
  const tl = gsap.timeline({ paused: true });
  const custom = await scene.build({
    root,
    q: gsap.utils.selector(root),
    gsap,
    tl,
    random: seededRandom(path),
    width: stage.width,
    height: stage.height,
    fps: stage.fps,
  });
  if (custom) return seekable(root, scene.duration, (t) => custom.seek(t));
  return seekable(root, scene.duration, (t) => {
    tl.seek(t);
  });
}

function toScene(value: unknown, path: string): Scene {
  const where = `${path === "" ? "" : `${path}/`}scene.js`;
  if (typeof value !== "object" || value === null) {
    throw new Error(`${where}: the default export must be { duration, build(ctx) }`);
  }
  const { duration, build } = value as Partial<Scene>;
  if (typeof duration !== "number" || !(duration > 0)) {
    throw new Error(`${where}: duration must be a number of seconds > 0, got ${String(duration)}`);
  }
  if (typeof build !== "function") throw new Error(`${where}: build must be a function`);
  return value as Scene;
}

/**
 * A `<link>` resolves `url()` and `@import` in the stylesheet against the
 * stylesheet, as authors expect, and its load event waits for the imports.
 */
export function stylesheetLink(path: string | URL): HTMLLinkElement {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = new URL(path, location.origin).href;
  return link;
}

/**
 * Replaces each `<style>` with a `<link>` to the same CSS, which the server
 * serves from the module's directory. The browser then resolves its url()
 * and @import against that directory, as it would for a file there; no CSS
 * is rewritten. The link keeps the `<style>`'s place, so the cascade order
 * is unchanged.
 */
async function linkStyles(fragment: DocumentFragment, moduleUrl: URL): Promise<void> {
  await Promise.all(
    [...fragment.querySelectorAll("style")].map(async (style) => {
      const response = await fetch(STYLE_PATH, { method: "POST", body: style.textContent });
      if (!response.ok) throw new Error(`cannot store a <style> of ${moduleUrl.pathname}`);
      style.replaceWith(stylesheetLink(new URL(styleFileName(await response.text()), moduleUrl)));
    }),
  );
}

/** Resolves when the stylesheet has loaded; rejects when it cannot. */
export function loaded(link: HTMLLinkElement): Promise<void> {
  return new Promise((done, fail) => {
    link.addEventListener("load", () => done(), { once: true });
    link.addEventListener(
      "error",
      () => fail(new Error(`cannot load stylesheet ${new URL(link.href).pathname}`)),
      { once: true },
    );
  });
}

async function fetchText(url: URL): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`cannot load ${url.pathname}: HTTP ${response.status}`);
  return response.text();
}

/** mulberry32, seeded with the FNV-1a hash of the module path. */
function seededRandom(path: string): () => number {
  let state = 0x811c9dc5;
  for (let i = 0; i < path.length; i++) {
    state = Math.imul(state ^ path.charCodeAt(i), 0x01000193);
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}
