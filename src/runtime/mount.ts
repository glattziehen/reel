import { gsap } from "gsap";
import type { Finding } from "../checks/findings.ts";
import { hoistFontFaces } from "./fonts.ts";
import { modulePath, moduleUrlPath, STYLE_PATH, styleFileName } from "./protocol.ts";
import { resolveMarkup } from "./resolve.ts";
import {
  placeSequence,
  seekable,
  seekChildren,
  type Placed,
  type Seekable,
  type Slot,
} from "./seek.ts";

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
  /** Seconds; omit it to end where the module's last `<reel-scene>` ends. */
  duration?: number;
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

/** A mounted module and its subtree. */
export type Mounted = Seekable & {
  /** Project-relative directory; `""` for the project root. */
  path: string;
  children: { module: Mounted; start: number; overlap: number }[];
};

/** A module that cannot mount, with the finding that says why. */
export class ModuleError extends Error {
  readonly finding: Finding;

  constructor(finding: Finding) {
    super(finding.message);
    this.finding = finding;
  }
}

/** Where a child module is mounted. */
type Parent = {
  path: string;
  /** Paths from the top module down to the parent. */
  ancestors: string[];
  /** Resolves once the parent's and every ancestor's stylesheets have loaded. */
  styled: Promise<void>;
};

// Defaults every module can override with its own `:host` and `reel-sequence`
// rules, which come later in the same tree. Children of a sequence stack on
// the parent's whole box, so an overlap shows both, the later one on top.
const MODULE_DEFAULTS = `:host { display: block; position: absolute; inset: 0; }
reel-sequence { display: block; position: absolute; inset: 0; }`;

const prefix = (path: string): string => (path === "" ? "" : `${path}/`);

/**
 * Mounts the module at project path `path` into a shadow root on `host`,
 * mounts its `<reel-scene>` children (in parallel, to any depth), builds it
 * and returns its seekable tree. Throws `ModuleError` naming the module when
 * it, or a module below it, cannot mount.
 */
export async function mountModule(
  host: HTMLElement,
  path: string,
  stage: Stage,
  parent?: Parent,
): Promise<Mounted> {
  const moduleUrl = new URL(moduleUrlPath(path), location.origin);
  // The file a missing module is reported in: where it is referenced, or itself at the top.
  const referencedIn =
    parent === undefined ? `${prefix(path)}scene.html` : `${prefix(parent.path)}scene.html`;
  const root = host.attachShadow({ mode: "open" });
  const [markup, exports] = await Promise.all([
    fetchText(new URL("scene.html", moduleUrl)),
    importScene(new URL("scene.js", moduleUrl)),
  ]);
  if (markup === undefined) {
    throw missing(referencedIn, `module ${label(path)} has no scene.html`, path);
  }
  if (!exports.ok) {
    if (exports.missing) {
      throw missing(`${prefix(path)}scene.js`, `module ${label(path)} has no scene.js`, path);
    }
    throw new ModuleError(
      runtimeError(`${prefix(path)}scene.js`, `module ${label(path)}: ${exports.message}`),
    );
  }
  const scene = toScene(exports.module.default, path);
  // Parse into an inert template first, so no asset starts loading from an unresolved URL.
  const template = document.createElement("template");
  template.innerHTML = markup;
  resolveMarkup(template.content, moduleUrl);
  await linkStyles(template.content, moduleUrl);
  const own = [...template.content.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]')];
  const defaults = document.createElement("style");
  defaults.textContent = MODULE_DEFAULTS;
  // Shared styles come first, so the module's own styles override them.
  root.append(defaults, ...stage.shared.map((shared) => stylesheetLink(shared)), template.content);
  // build() and the first capture must see every rule, including @imports.
  const ownStyled = Promise.all(
    [...root.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]')].map(loaded),
  ).then(() => {
    hoistFontFaces(
      path,
      own.flatMap((link) => (link.sheet === null ? [] : [link.sheet])),
    );
  });
  // Inherited styles from ancestors reach this module through its host, so
  // build() waits for them too; that keeps a build's layout independent of
  // which load finished first.
  const styled =
    parent === undefined ? ownStyled : Promise.all([parent.styled, ownStyled]).then(() => {});
  // Children load while this module's stylesheets do; only their builds wait.
  const [, children] = await Promise.all([
    styled,
    mountChildren(root, path, stage, parent, styled),
  ]);
  const duration = scene.duration ?? sequenceEnd(children);
  if (duration === undefined) {
    throw new ModuleError({
      code: "scene_export_invalid",
      severity: "error",
      file: `${prefix(path)}scene.js`,
      message: `module ${label(path)}: duration is missing, and there is no <reel-scene> to take it from`,
      fix: "export a duration in seconds, or mount child modules in a <reel-sequence>",
    });
  }
  const tl = gsap.timeline({ paused: true });
  let custom: void | CustomSeek;
  try {
    custom = await scene.build({
      root,
      q: gsap.utils.selector(root),
      gsap,
      tl,
      random: seededRandom(path),
      width: stage.width,
      height: stage.height,
      fps: stage.fps,
    });
  } catch (error) {
    throw new ModuleError(
      runtimeError(
        `${prefix(path)}scene.js`,
        `module ${label(path)}: build threw: ${messageOf(error)}`,
      ),
    );
  }
  const drive = custom ? (t: number) => custom.seek(t) : (t: number) => void tl.seek(t);
  const seekKids = seekChildren(children, stage.fps);
  const module = seekable(root, duration, async (t) => {
    try {
      await drive(t);
    } catch (error) {
      throw new Error(`module ${label(path)}: seek(${t}) threw: ${messageOf(error)}`);
    }
    await seekKids(t);
  });
  return {
    ...module,
    path,
    children: children.map(({ module: child, start, overlap }) => ({
      module: child,
      start,
      overlap,
    })),
  };
}

type Child = Placed & { module: Mounted; overlap: number };

/**
 * Mounts every `<reel-scene>` in `root` and places it: children of one
 * `<reel-sequence>` play back to back, and a `<reel-scene>` outside any
 * sequence starts at its `start`, or 0.
 */
async function mountChildren(
  root: ShadowRoot,
  path: string,
  stage: Stage,
  parent: Parent | undefined,
  styled: Promise<void>,
): Promise<Child[]> {
  const file = `${prefix(path)}scene.html`;
  const invalid = (message: string, fix: string) =>
    new ModuleError({ code: "module_markup_invalid", severity: "error", file, message, fix });
  const ancestors = parent === undefined ? [path] : [...parent.ancestors, path];
  const hosts = [...root.querySelectorAll<HTMLElement>("reel-scene")];
  const refs = hosts.map((host) => {
    const src = host.getAttribute("src") ?? "";
    if (host.parentElement?.closest("reel-scene")) {
      throw invalid(
        `<reel-scene src="${src}"> is inside another <reel-scene>`,
        "close every <reel-scene> with </reel-scene>: HTML has no self-closing custom elements",
      );
    }
    const childPath = modulePath(path, src);
    if (childPath === undefined) {
      throw invalid(
        `<reel-scene src="${src}"> does not name a module directory inside the project`,
        "set src to the child module's directory, relative to this module",
      );
    }
    if (ancestors.includes(childPath)) {
      throw new ModuleError({
        code: "module_cycle",
        severity: "error",
        file,
        message: `modules mount each other: ${[...ancestors, childPath].map(label).join(" → ")}`,
        fix: `remove the <reel-scene src="${src}"> that closes the cycle`,
      });
    }
    return {
      host,
      path: childPath,
      start: seconds(host, "start", invalid),
      overlap: seconds(host, "overlap", invalid),
      sequence: host.closest("reel-sequence"),
    };
  });
  const modules = await Promise.all(
    refs.map((ref) => mountModule(ref.host, ref.path, stage, { path, ancestors, styled })),
  );
  const children: Child[] = [];
  const groups = new Map<Element | null, number[]>();
  refs.forEach((ref, i) => {
    // A scene outside any sequence is placed on its own.
    const key = ref.sequence ?? ref.host;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  });
  for (const indexes of groups.values()) {
    const slots: Slot[] = indexes.map((i, n) => {
      const ref = refs[i]!;
      const previous = n === 0 ? undefined : modules[indexes[n - 1]!]!;
      if (ref.overlap !== undefined && ref.start === undefined) {
        if (previous === undefined) {
          throw invalid(
            `<reel-scene src="${ref.host.getAttribute("src")}"> has an overlap but no scene before it`,
            "remove overlap from the first scene of a sequence",
          );
        }
        if (ref.overlap > previous.duration) {
          throw invalid(
            `<reel-scene src="${ref.host.getAttribute("src")}"> overlaps ${ref.overlap} s, longer than the ${previous.duration} s scene before it`,
            `set overlap to at most ${previous.duration}`,
          );
        }
      }
      return {
        duration: modules[i]!.duration,
        ...(ref.start === undefined ? {} : { start: ref.start }),
        ...(ref.overlap === undefined ? {} : { overlap: ref.overlap }),
      };
    });
    placeSequence(slots).forEach(({ start, overlap }, n) => {
      const i = indexes[n]!;
      children[i] = { host: refs[i]!.host, module: modules[i]!, start, overlap };
    });
  }
  return children;
}

/** Where the last child ends; `undefined` without children. */
function sequenceEnd(children: Child[]): number | undefined {
  if (children.length === 0) return undefined;
  return Math.max(...children.map((child) => child.start + child.module.duration));
}

function seconds(
  host: Element,
  name: "start" | "overlap",
  invalid: (message: string, fix: string) => ModuleError,
): number | undefined {
  const value = host.getAttribute(name);
  if (value === null) return undefined;
  const number = Number(value);
  if (value.trim() === "" || !Number.isFinite(number) || number < 0) {
    throw invalid(
      `<reel-scene src="${host.getAttribute("src")}"> has ${name}="${value}", which is not a number of seconds >= 0`,
      `set ${name} to a number of seconds, e.g. ${name}="0.5"`,
    );
  }
  return number;
}

function toScene(value: unknown, path: string): Scene {
  const invalid = (message: string, fix: string) =>
    new ModuleError({
      code: "scene_export_invalid",
      severity: "error",
      file: `${prefix(path)}scene.js`,
      message: `module ${label(path)}: ${message}`,
      fix,
    });
  if (typeof value !== "object" || value === null) {
    throw invalid(
      "the default export must be { duration, build(ctx) }",
      "export default { duration, build(ctx) { … } }",
    );
  }
  const { duration, build } = value as Partial<Scene>;
  if (
    duration !== undefined &&
    (typeof duration !== "number" || !(duration > 0) || !Number.isFinite(duration))
  ) {
    throw invalid(
      `duration must be a number of seconds > 0, got ${String(duration)}`,
      "set duration to the module's length in seconds",
    );
  }
  if (typeof build !== "function") {
    throw invalid("build must be a function", "export default { duration, build(ctx) { … } }");
  }
  return value as Scene;
}

/** A module's name in messages. */
function label(path: string): string {
  return path === "" ? "(root)" : path;
}

function missing(file: string, message: string, path: string): ModuleError {
  return new ModuleError({
    code: "missing_file",
    severity: "error",
    file,
    message,
    fix: `create ${prefix(path)}scene.html and ${prefix(path)}scene.js, or fix the <reel-scene src>`,
  });
}

export function runtimeError(file: string | undefined, message: string): Finding {
  return {
    code: "runtime_error",
    severity: "error",
    ...(file === undefined ? {} : { file }),
    message,
    fix: "fix the error in the module's scene.js or scene.html",
  };
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type Imported =
  | { ok: true; module: { default?: unknown } }
  | { ok: false; missing: boolean; message: string };

/** Imports `scene.js`; on failure, tells a missing file from one that does not run. */
async function importScene(url: URL): Promise<Imported> {
  try {
    return {
      ok: true,
      module: (await import(/* @vite-ignore */ url.href)) as { default?: unknown },
    };
  } catch (error) {
    // A failed import does not say whether the file is missing; the server does.
    const response = await fetch(url).catch(() => undefined);
    return { ok: false, missing: response?.status === 404, message: messageOf(error) };
  }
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

/** The file's text; `undefined` when the server has no such file. */
async function fetchText(url: URL): Promise<string | undefined> {
  const response = await fetch(url);
  if (response.status === 404) return undefined;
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
