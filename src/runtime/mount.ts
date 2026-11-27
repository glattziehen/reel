import { gsap } from "gsap";
import type { Finding } from "../checks/findings.ts";
import { dropFontFaces, hoistFontFaces } from "./fonts.ts";
import { firstFrameAtOrAfter, framesOf } from "./frames.ts";
import { styleFileName, versionedUrlPath } from "./protocol.ts";
import { holdVideos, MediaMarkupError, ModuleMedia } from "./media.ts";
import { resolveMarkup } from "./resolve.ts";
import { checkScenes, isProblem, moduleLabel as label, type SceneRef } from "./scenes.ts";
import { placeSequence, seekable, seekChildren, type Placed } from "./seek.ts";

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
  /** Paused; the runtime seeks it, before the `seek` that `build` may return. */
  tl: gsap.core.Timeline;
  /** Seeded by the module path: the same sequence on every load. */
  random: () => number;
  width: number;
  height: number;
  fps: number;
};

/** Returned by `build` for canvas, Three.js or hand-written drawing; runs after `ctx.tl` is seeked. */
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
  /** Whether the page captures frames: `<video>` files are then never loaded. */
  capture: boolean;
  /** Above 0, module URLs carry it; see `VERSION_PREFIX`. */
  version?: number;
};

/** A mounted module and its subtree. */
export type Mounted = Placed["module"] & {
  /** Project-relative directory; `""` for the project root. */
  path: string;
  /** The element whose shadow root holds the module. */
  host: HTMLElement;
  children: { module: Mounted; startFrame: number; overlapFrames: number }[];
  /** Its `<img>`, `<video>` and `<audio>` elements, for capture. */
  media: ModuleMedia;
  /** Whether its parent hides it at the last seek. */
  isHidden(): boolean;
  /** Stops native playback in it and every module below it. */
  stop(): void;
  /** Releases what it and the modules below it hold: timeline, observers, videos. */
  dispose(): void;
  /** Where it is mounted; `undefined` for the module the page renders. */
  parent: Parent | undefined;
  /** The mounted parent; set once the parent is built. */
  up: Mounted | undefined;
  /**
   * Places the children again from their current frame counts and, without a
   * declared duration, derives the module's own; after a child was replaced.
   */
  relayout(): void;
  /** `scene.js`'s `expect` export, unchecked; `reel check` reads it (`src/checks/assertions.ts`). */
  expect: unknown;
};

/** A module that cannot mount or seek, with the finding that says why. */
export class ModuleError extends Error {
  readonly finding: Finding;

  constructor(finding: Finding) {
    super(finding.message);
    this.finding = finding;
  }
}

/** Where a child module is mounted. */
export type Parent = {
  path: string;
  /** Paths from the top module down to the parent. */
  ancestors: string[];
  /** Resolves once the parent's and every ancestor's stylesheets have loaded. */
  styled: Promise<void>;
  /** The child's index among its siblings, and its ancestors', from the top module down. */
  position: number[];
};

// Defaults every module can override with its own `:host` and `reel-sequence`
// rules, which come later in the same tree. Children of a sequence stack on
// the parent's whole box, so an overlap shows both, the later one on top.
// They are set from inside the child: rules from the parent's tree would
// beat the child's own `:host` rules. CSS animations start paused, so none
// plays on the page's real clock before the first seek pauses it and sets
// its time: one that had played, then was seeked onto an iteration boundary
// on a fresh page under load, was drawn about 12 ms off in 16 of 200 tries.
const MODULE_DEFAULTS = `:host { display: block; position: absolute; inset: 0; }
reel-sequence { display: block; position: absolute; inset: 0; }
:host, *, ::before, ::after { animation-play-state: paused !important; }`;

// Hides an inactive module. It is adopted into the module's own shadow root,
// after all its styles: `!important` from the inner tree beats any rule or
// inline style from the parent's, and the `:is()` gives it ten ids of
// specificity against the module's own `:host` rules. The authored `display`
// is never written, so it applies again as soon as the sheet is disabled.
// Nothing outside the module can beat its own `!important` `:host` rules
// (inner-tree importance wins), and an `@layer` or a dropped adopted sheet
// beats this one, so `mount` checks once that it works.
const HIDDEN = ":host(:is(*, #r#e#e#l#h#i#d#d#e#n)) { display: none !important; }";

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
  try {
    return await mount(host, path, stage, parent);
  } catch (error) {
    if (error instanceof ModuleError) throw error;
    throw new ModuleError(
      runtimeError(`${prefix(path)}scene.html`, `module ${label(path)}: ${messageOf(error)}`),
    );
  }
}

async function mount(
  host: HTMLElement,
  path: string,
  stage: Stage,
  parent: Parent | undefined,
): Promise<Mounted> {
  const moduleUrl = new URL(versionedUrlPath(path, stage.version ?? 0), location.origin);
  // A missing module is reported where it is referenced, or as itself at the top.
  const referencedIn = `${prefix(parent?.path ?? path)}scene.html`;
  // The viewer re-mounts a changed module into the same host, so the
  // parent's tweens and selectors still reach it; the old tree goes once the
  // new markup is ready to take its place.
  const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  const hidden = new CSSStyleSheet();
  hidden.replaceSync(HIDDEN);
  hidden.disabled = true;
  const [markup, exports] = await Promise.all([
    fetchText(new URL("scene.html", moduleUrl)),
    importScene(new URL("scene.js", moduleUrl)),
  ]);
  if (markup === "outside") {
    throw new ModuleError({
      code: "module_markup_invalid",
      severity: "error",
      file: referencedIn,
      message: `module ${label(path)} lies outside the project through a symlink`,
      fix: "move the module into the project, or point <reel-scene src> at one inside it",
    });
  }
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
  if (stage.capture) holdVideos(template.content);

  // Children start loading now, while this module's styles are prepared and
  // load; only their builds wait for those styles (see `styled`).
  const styled = Promise.withResolvers<void>();
  styled.promise.catch(() => {});
  const ancestors = [...(parent?.ancestors ?? []), path];
  const refs = childScenes(template.content, path, ancestors);
  const position = parent?.position ?? [];
  const childMounts = Promise.all(
    refs.map((ref, i) =>
      mountModule(ref.host, ref.path, stage, {
        path,
        ancestors,
        styled: styled.promise,
        position: [...position, i],
      }),
    ),
  );
  childMounts.catch(() => {});

  await linkStyles(template.content, moduleUrl);
  const own = [...template.content.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]')];
  const defaults = document.createElement("style");
  defaults.textContent = MODULE_DEFAULTS;
  // Shared styles come first, so the module's own styles override them.
  root.adoptedStyleSheets = [];
  root.replaceChildren(
    defaults,
    ...stage.shared.map((shared) => stylesheetLink(shared)),
    template.content,
  );
  // build() and the first capture must see every rule, including @imports.
  const ownStyled = Promise.all(
    [...root.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]')].map(loaded),
  ).then(() => {
    hoistFontFaces(
      position,
      own.flatMap((link) => (link.sheet === null ? [] : [link.sheet])),
    );
  });
  // Styles inherited from ancestors reach this module through its host, so
  // build() waits for them too; a build's layout then does not depend on
  // which load finished first.
  styled.resolve(
    parent === undefined ? ownStyled : Promise.all([parent.styled, ownStyled]).then(() => {}),
  );
  const [, modules] = await Promise.all([styled.promise, childMounts]);
  // Only now is the host surely in the page's document: until its parent
  // inserts its markup, it belongs to the parent's inert template, and a
  // constructed sheet cannot be adopted across documents.
  root.adoptedStyleSheets = [hidden];
  const children = place(refs, modules, path, stage.fps);
  const derived = () =>
    Math.max(...children.map((child) => child.startFrame + child.module.frames));

  let frames: number;
  let duration: number;
  if (scene.duration !== undefined) {
    duration = scene.duration;
    frames = framesOf(duration, stage.fps);
  } else if (children.length > 0) {
    frames = derived();
    duration = frames / stage.fps;
  } else {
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
  let media: ModuleMedia | undefined;
  // Unset during the check below, which runs before the media are read.
  let mounted: Mounted | undefined;
  const hide = (hide: boolean) => {
    hidden.disabled = !hide;
    // A hidden subtree is not seeked, so nothing below would stop its videos.
    if (hide) mounted?.stop();
    // build() or seek() may have replaced the module's adopted sheets.
    if (hide && root.adoptedStyleSheets.at(-1) !== hidden) {
      root.adoptedStyleSheets = [...root.adoptedStyleSheets.filter((s) => s !== hidden), hidden];
    }
  };
  // One style recalculation per mount, so hiding stays free on every frame.
  hide(true);
  const hideable = getComputedStyle(host).display === "none";
  hide(false);
  if (!hideable) {
    throw new ModuleError({
      code: "runtime_error",
      severity: "error",
      file: `${prefix(path)}scene.html`,
      message: `module ${label(path)}: its styles keep reel from hiding it while it is inactive, so it would paint over other modules`,
      fix: "remove !important from display in the module's :host rules, including those inside @layer",
    });
  }
  // A paused timeline at 0 does not render on seek(0), so a set() at 0 would
  // not show on a page whose first frame is 0. Playing it through once also
  // records every tween's start values in timeline order, not seek order.
  tl.progress(1, true).progress(0, true);
  // The timeline first, so a custom seek can tween its HTML and still draw last.
  const drive = async (t: number) => {
    tl.seek(t);
    if (custom) await custom.seek(t);
  };
  const seekKids = seekChildren(children, stage.fps);
  try {
    media = new ModuleMedia(root, `${prefix(path)}scene.html`, stage.fps, stage.capture);
  } catch (error) {
    if (!(error instanceof MediaMarkupError)) throw error;
    throw new ModuleError({
      code: "module_markup_invalid",
      severity: "error",
      file: `${prefix(path)}scene.html`,
      message: `module ${label(path)}: ${error.message}`,
      fix: error.fix,
    });
  }
  const module = seekable(root, duration, async (t) => {
    try {
      await drive(t);
    } catch (error) {
      throw new ModuleError(
        runtimeError(
          `${prefix(path)}scene.js`,
          `module ${label(path)}: seek(${t}) threw: ${messageOf(error)}`,
        ),
      );
    }
    await Promise.all([seekKids(t), media.seek(t)]);
  });
  mounted = {
    ...module,
    frames,
    hide,
    path,
    host,
    children,
    media,
    isHidden: () => !hidden.disabled,
    stop() {
      media!.stop();
      for (const child of children) child.module.stop();
    },
    dispose() {
      tl.kill();
      media!.dispose();
      for (const child of children) child.module.dispose();
    },
    parent,
    up: undefined,
    relayout() {
      const placed = place(
        refs,
        children.map((child) => child.module),
        path,
        stage.fps,
      );
      // In place: the seek closure holds this array.
      placed.forEach((child, i) => Object.assign(children[i]!, child));
      if (scene.duration === undefined) {
        mounted!.frames = derived();
        mounted!.duration = mounted!.frames / stage.fps;
      }
    },
    expect: exports.module.expect,
  };
  for (const child of children) child.module.up = mounted;
  return mounted;
}

/**
 * Re-mounts every mount of the modules at `paths` (a changed module re-mounts
 * with its subtree) into the same hosts, from URLs carrying `stage.version`,
 * and places the tree again, since a new duration moves every later sibling
 * and changes a derived parent duration. Returns the new top module. A mount
 * that fails leaves its host empty and rejects with its `ModuleError` after
 * the others are in place; the next call can replace it again.
 */
export async function remount(top: Mounted, paths: Set<string>, stage: Stage): Promise<Mounted> {
  const targets: Mounted[] = [];
  const visit = (module: Mounted) => {
    if (paths.has(module.path)) targets.push(module);
    else for (const child of module.children) visit(child.module);
  };
  visit(top);
  for (const old of targets) {
    old.dispose();
    // The new mount hoists its faces again, at the same place.
    dropFontFaces(old.parent?.position ?? []);
  }
  const results = await Promise.allSettled(
    targets.map(async (old) => {
      const parent = old.parent && { ...old.parent, styled: Promise.resolve() };
      try {
        return await mountModule(old.host, old.path, stage, parent);
      } catch (error) {
        // Half-built markup would paint; an empty host shows the failure.
        old.host.shadowRoot?.replaceChildren();
        throw error;
      }
    }),
  );
  let failure: unknown;
  let result = top;
  results.forEach((settled, i) => {
    const old = targets[i]!;
    if (settled.status === "rejected") {
      failure ??= settled.reason;
      return;
    }
    const fresh = settled.value;
    fresh.up = old.up;
    if (old.up === undefined) result = fresh;
    for (const child of old.up?.children ?? []) if (child.module === old) child.module = fresh;
  });
  // Children before parents: a parent's derived duration needs its children's.
  for (const target of targets) {
    for (let at = target.up; at !== undefined; at = at.up) at.relayout();
  }
  if (failure !== undefined) throw failure;
  return result;
}

type ChildRef = {
  host: HTMLElement;
  path: string;
  start?: number;
  overlap?: number;
  sequence: number | null;
};

/** Finds and checks the `<reel-scene>`s in a module's parsed markup. */
function childScenes(fragment: DocumentFragment, path: string, ancestors: string[]): ChildRef[] {
  const sequences = [...fragment.querySelectorAll("reel-sequence")];
  const hosts = [...fragment.querySelectorAll<Element>("reel-scene")];
  const refs: SceneRef[] = hosts.map((host) => {
    const sequence = host.closest("reel-sequence");
    return {
      src: host.getAttribute("src"),
      start: host.getAttribute("start"),
      overlap: host.getAttribute("overlap"),
      sequence: sequence === null ? null : sequences.indexOf(sequence),
      nested: host.parentElement?.closest("reel-scene") != null,
      foreign: inForeignContent(host),
      inSelect: host.closest("select") !== null,
    };
  });
  const parentAncestors = ancestors.slice(0, -1);
  return checkScenes(path, parentAncestors, refs).map((checked, i) => {
    if (isProblem(checked)) {
      throw new ModuleError({ ...checked, severity: "error", file: `${prefix(path)}scene.html` });
    }
    return { host: hosts[i] as HTMLElement, sequence: refs[i]!.sequence, ...checked };
  });
}

/** Whether `element` or an ancestor is SVG or MathML, `<foreignObject>` content included. */
function inForeignContent(element: Element): boolean {
  for (let at: Element | null = element; at !== null; at = at.parentElement) {
    if (at.namespaceURI !== "http://www.w3.org/1999/xhtml") return true;
  }
  return false;
}

/**
 * Places mounted children on the parent's frames: children of one
 * `<reel-sequence>` play back to back, and a `<reel-scene>` outside any
 * sequence starts at its `start`, or 0.
 */
function place(
  refs: ChildRef[],
  modules: Mounted[],
  path: string,
  fps: number,
): Mounted["children"] {
  const children: Mounted["children"] = [];
  const groups = new Map<number | HTMLElement, number[]>();
  refs.forEach((ref, i) => {
    const key = ref.sequence ?? ref.host;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  });
  for (const indexes of groups.values()) {
    indexes.forEach((i, n) => {
      const ref = refs[i]!;
      const previous = n === 0 ? undefined : modules[indexes[n - 1]!]!;
      if (ref.overlap !== undefined && ref.start === undefined && previous !== undefined) {
        if (firstFrameAtOrAfter(ref.overlap, fps) > previous.frames) {
          throw new ModuleError({
            code: "module_markup_invalid",
            severity: "error",
            file: `${prefix(path)}scene.html`,
            message: `<reel-scene src="${ref.host.getAttribute("src")}"> overlaps ${ref.overlap} s, longer than the ${previous.duration} s scene before it`,
            fix: `set overlap to at most ${previous.duration}`,
          });
        }
      }
    });
    const slots = indexes.map((i) => ({
      frames: modules[i]!.frames,
      ...(refs[i]!.start === undefined ? {} : { start: refs[i]!.start }),
      ...(refs[i]!.overlap === undefined ? {} : { overlap: refs[i]!.overlap }),
    }));
    placeSequence(slots, fps).forEach(({ startFrame, overlapFrames }, n) => {
      const i = indexes[n]!;
      children[i] = { module: modules[i]!, startFrame, overlapFrames };
    });
  }
  return children;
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
  | { ok: true; module: { default?: unknown; expect?: unknown } }
  | { ok: false; missing: boolean; message: string };

/** Imports `scene.js`; on failure, tells a missing file from one that does not run. */
async function importScene(url: URL): Promise<Imported> {
  try {
    return {
      ok: true,
      module: (await import(/* @vite-ignore */ url.href)) as {
        default?: unknown;
        expect?: unknown;
      },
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
      const id = await sha1(style.textContent ?? "");
      style.replaceWith(stylesheetLink(new URL(styleFileName(id), moduleUrl)));
    }),
  );
}

async function sha1(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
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

/**
 * The file's text; `undefined` when the server has no such file, `"outside"`
 * when it lies outside the project through a symlink.
 */
async function fetchText(url: URL): Promise<string | undefined | "outside"> {
  const response = await fetch(url);
  if (response.status === 404) return undefined;
  if (response.status === 403) return "outside";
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
