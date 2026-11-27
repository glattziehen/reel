import type { Finding } from "../checks/findings.ts";
import {
  loaded,
  messageOf,
  ModuleError,
  mountModule,
  runtimeError,
  stylesheetLink,
  type Mounted,
} from "./mount.ts";

/** Written into the page by the server as JSON in `#reel-boot`. */
export type Boot = {
  width: number;
  height: number;
  fps: number;
  /** URL paths of the project's shared stylesheets. */
  shared: string[];
  /** Project-relative module directory; `""` for the root. */
  module: string;
};

/** One mounted module, placed in the time of the module the page renders. */
export type ModuleInfo = {
  /** Project-relative directory; `""` for the project root. */
  path: string;
  /** The parent's `path`; `null` for the module the page renders. */
  parent: string | null;
  /** Second of the rendered module's time at which this module's time 0 falls. */
  start: number;
  /** The module's own duration, declared or derived. */
  duration: number;
  /** Seconds shared with the previous child of the same sequence. */
  overlap: number;
};

/** The page contract the renderer drives. */
export type ReelPage = {
  duration: number;
  fps: number;
  seek(t: number): Promise<void>;
  /** Every mounted module, parents before children, siblings in document order. */
  modules: ModuleInfo[];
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
  try {
    const root = await mountModule(stage, boot.module, boot);
    window.__reel = {
      duration: root.duration,
      fps: boot.fps,
      seek: root.seek,
      modules: describe(root, null, 0),
    };
  } catch (error) {
    window.__reelFindings = [
      error instanceof ModuleError ? error.finding : runtimeError(undefined, messageOf(error)),
    ];
  }
}

function describe(
  module: Mounted,
  parent: string | null,
  start: number,
  overlap = 0,
): ModuleInfo[] {
  return [
    { path: module.path, parent, start, duration: module.duration, overlap },
    ...module.children.flatMap((child) =>
      describe(child.module, module.path, start + child.start, child.overlap),
    ),
  ];
}

await boot();
