// First: the viewer's page freezes time before GSAP or a module can read it.
import "./live.ts";
import type { Finding } from "../checks/findings.ts";
import {
  loaded,
  messageOf,
  ModuleError,
  mountModule,
  remount,
  runtimeError,
  stylesheetLink,
  type Mounted,
} from "./mount.ts";
import { setPlaying, useFrames, type FrameSources, type MediaTag } from "./media.ts";
import { probe, type ProbedElement } from "./probe.ts";
import { clearRegistry, hostOf, mountOf, register, resolve } from "./registry.ts";

/** Written into the page by the server as JSON in `#reel-boot`. */
export type Boot = {
  width: number;
  height: number;
  fps: number;
  /** URL paths of the project's shared stylesheets. */
  shared: string[];
  /** Project-relative module directory; `""` for the root. */
  module: string;
  /** Pages that capture frames never load `<video>` files; see `src/runtime/media.ts`. */
  capture: boolean;
  /** The viewer's page: time stands still and blocked URLs are collected; see `src/runtime/live.ts`. */
  live: boolean;
};

/** One mount of a module, placed in the time of the module the page renders. */
export type ModuleInfo = {
  /**
   * Stable mount id: the module's path with `%` and `#` escaped as `%25` and
   * `%23`, then `#2`, `#3`… for its second and later mounts in document
   * order. `""` for the project root.
   */
  id: string;
  /** The parent mount's id; `null` for the module the page renders. */
  parentId: string | null;
  /** Project-relative directory; `""` for the project root. */
  path: string;
  /** Second of the rendered module's time on which this mount's frame 0 falls; a whole frame. */
  start: number;
  /** End of the frames it shows: `start` plus its frame count / fps. */
  end: number;
  /** The module's own duration, declared or derived. */
  duration: number;
  /** Seconds its window shares with the previous sibling's; whole frames, 0 if none. */
  overlap: number;
  /** `scene.js`'s `expect` export as written, when it has one; see `src/checks/assertions.ts`. */
  expect?: unknown;
};

/** A `<video>` or `<audio>` of one mount. */
export type MediaInfo = MediaTag & {
  /** The mount it belongs to; see `ModuleInfo.id`. */
  mount: string;
};

/** The page contract the renderer drives. */
export type ReelPage = {
  duration: number;
  fps: number;
  /** Rejects with an error carrying `finding` when a module's seek throws. */
  seek(t: number): Promise<void>;
  /** Every mount: parents before children, siblings in document order. */
  modules: ModuleInfo[];
  /** The element whose shadow root holds mount `id`. */
  host(id: string): HTMLElement | undefined;
  /** The mount id of the module whose shadow tree holds `node`; a host belongs to its parent. */
  mountOf(node: Node): string | undefined;
  /** Every rendered element of the current frame, in flat-tree order; see `src/runtime/probe.ts`. */
  probe(): ProbedElement[];
  /** The elements a `(module, selector)` pair names; see `resolve` in `src/runtime/registry.ts`. */
  resolve(id: string, selector: string): Element[];
  /** Every `<video>` and `<audio>` found once each module was built, in mount order. */
  media: MediaInfo[];
  /** Turns on capture's frame swap: each `<video>` shows extracted frames by time. */
  useFrames(sources: FrameSources): void;
  /** Waits until what the last seek shows can be painted: fonts and images. Returns new problems. */
  settle(): Promise<Finding[]>;
  /**
   * Viewer: re-mounts every mount of the modules at these paths from URLs
   * carrying `version`, then updates `duration`, `modules` and `media`.
   * Rejects with an error carrying `finding` when one cannot mount; its host
   * stays empty until a later update replaces it.
   */
  update(paths: string[], version: number): Promise<void>;
  /** Viewer: whether `<video>` elements play natively between seeks. */
  setPlaying(playing: boolean): void;
};

declare global {
  interface Window {
    __reel?: ReelPage;
    /** Set instead of `__reel` when the module tree cannot mount. */
    __reelFindings?: Finding[];
  }
}

async function boot(): Promise<void> {
  const boot = JSON.parse(document.getElementById("reel-boot")?.textContent ?? "null") as Boot;
  const stage = document.getElementById("reel-stage");
  if (stage === null) throw new Error("reel: the page has no #reel-stage");
  // In the document, shared stylesheets provide @font-face rules and :root tokens.
  const links = boot.shared.map((path) => stylesheetLink(path));
  document.head.append(...links);
  await Promise.all(links.map(loaded));
  // The module mounts on a scene host in the stage, as it would in a parent,
  // so its :host rules size it the same alone and mounted.
  const host = document.createElement("reel-scene");
  stage.append(host);
  try {
    let root = await mountModule(host, boot.module, boot);
    const media: MediaInfo[] = [];
    const page: ReelPage = {
      duration: root.duration,
      fps: boot.fps,
      seek: (t) => root.seek(t),
      modules: describe(root, boot.fps, media),
      host: hostOf,
      mountOf,
      probe: () => probe(stage, boot.width, boot.height),
      resolve,
      media,
      useFrames,
      settle: () => settle(root),
      async update(paths, version) {
        try {
          root = await remount(root, new Set(paths), { ...boot, version });
        } finally {
          // Also after a failure: the mounts that did succeed are in the tree.
          clearRegistry();
          media.length = 0;
          page.modules = describe(root, boot.fps, media);
          page.duration = root.duration;
        }
      },
      setPlaying,
    };
    window.__reel = page;
  } catch (error) {
    window.__reelFindings = [
      error instanceof ModuleError ? error.finding : runtimeError(undefined, messageOf(error)),
    ];
  }
}

/** Fonts, and the images of every module the last seek left visible. */
async function settle(root: Mounted): Promise<Finding[]> {
  const visible: Mounted[] = [];
  const visit = (module: Mounted) => {
    if (module.isHidden()) return;
    visible.push(module);
    for (const child of module.children) visit(child.module);
  };
  visit(root);
  const [, ...problems] = await Promise.all([
    document.fonts.ready,
    ...visible.map((module) => module.media.settle()),
  ]);
  return problems.flat();
}

/** Lists every mount in document order, assigning and registering its id, and collects its media. */
function describe(root: Mounted, fps: number, media: MediaInfo[]): ModuleInfo[] {
  const seen = new Map<string, number>();
  const modules: ModuleInfo[] = [];
  const visit = (
    module: Mounted,
    parentId: string | null,
    startFrame: number,
    overlapFrames: number,
  ) => {
    const count = (seen.get(module.path) ?? 0) + 1;
    seen.set(module.path, count);
    // Escaped, a path has no `#`, so no directory name can pass for a repeat mount.
    const escaped = module.path.replaceAll("%", "%25").replaceAll("#", "%23");
    const id = count === 1 ? escaped : `${escaped}#${count}`;
    register(id, module.host);
    for (const tag of module.media.tags) media.push({ ...tag, mount: id });
    modules.push({
      id,
      parentId,
      path: module.path,
      start: startFrame / fps,
      end: (startFrame + module.frames) / fps,
      duration: module.duration,
      overlap: overlapFrames / fps,
      ...(module.expect === undefined ? {} : { expect: module.expect }),
    });
    for (const child of module.children) {
      visit(child.module, id, startFrame + child.startFrame, child.overlapFrames);
    }
  };
  visit(root, null, 0, 0);
  return modules;
}

await boot();
