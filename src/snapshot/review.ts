// Which frames the `--review` sheets show and how each is labelled. Pure
// arithmetic on the page's mounts, in whole frames of the rendered page.

import type { ModuleInfo } from "../runtime/index.ts";

/** One frame on a sheet: a frame index of the page and the module it shows. */
export type ReviewFrame = { frame: number; module: string };

/** A boundary where some module starts or ends, and the frames around it. */
export type ReviewCut = {
  /** First frame after the cut. */
  frame: number;
  /** Modules whose last frame is just before the cut, and those whose first frame is at it. */
  ends: string[];
  starts: string[];
  frames: ReviewFrame[];
};

export type ReviewPlan = { modules: ReviewFrame[]; cuts: ReviewCut[] };

type Window = { mount: ModuleInfo; first: number; end: number };

/** "Just after it starts": this far in, so an entrance animation has mostly played. */
const SETTLE_SECONDS = 0.5;
/** A cut strip spans this long on each side of the cut. */
const STRIP_SECONDS = 0.2;

/**
 * Plans the review frames for the page's mounts. `scope` is the mount whose
 * subtree is reviewed. A cut is any frame inside the scope's window where a
 * module starts or ends; the scope's own start and end count only when they
 * fall inside the page (`--in-parent`), since alone they are the video's ends.
 */
export function planReview(
  modules: ModuleInfo[],
  fps: number,
  frames: number,
  scope: string,
): ReviewPlan {
  const windows = visibleWindows(modules, fps, frames);
  const inScope = windows.filter((window) => isWithin(window.mount, scope, modules));
  const labelAt = (frame: number) => label(moduleAt(windows, frame)?.path ?? "");

  // A parent's frames would repeat its children's, and its midpoint can land
  // on a cut between them; it gets a frame only where no child covers it.
  const parents = new Set(modules.map((mount) => mount.parentId));
  const moduleFrames = new Set<number>();
  for (const { mount, first, end } of inScope) {
    const length = end - first;
    for (const frame of [
      first + Math.min(Math.round(SETTLE_SECONDS * fps), Math.floor(length / 4)),
      first + Math.floor(length / 2),
    ]) {
      if (!parents.has(mount.id) || moduleAt(windows, frame) === mount) moduleFrames.add(frame);
    }
  }

  // Every change while the scope shows is a seam, including a neighbour
  // ending inside the scope's overlap with it.
  const shown = windows.find((window) => window.mount.id === scope) ?? { first: 0, end: -1 };
  const cutFrames = new Set<number>();
  for (const { first, end } of windows) {
    for (const boundary of [first, end]) {
      if (boundary > 0 && boundary < frames && boundary >= shown.first && boundary <= shown.end) {
        cutFrames.add(boundary);
      }
    }
  }
  const strip = Math.max(1, Math.round(STRIP_SECONDS * fps));
  const cuts = sorted(cutFrames).map((frame) => ({
    frame,
    ends: windows
      .filter((window) => window.end === frame)
      .map((window) => label(window.mount.path)),
    starts: windows
      .filter((window) => window.first === frame)
      .map((window) => label(window.mount.path)),
    frames: sorted(
      new Set(
        [frame - strip, frame - 1, frame, frame + 1, frame + strip].filter(
          (n) => n >= 0 && n < frames,
        ),
      ),
    ).map((n) => ({ frame: n, module: labelAt(n) })),
  }));

  return {
    modules: sorted(moduleFrames).map((frame) => ({ frame, module: labelAt(frame) })),
    cuts,
  };
}

/** The root module's path is `""` in mount data and `.` wherever a person or agent reads it. */
export function label(path: string): string {
  return path === "" ? "." : path;
}

/** Each mount's frames on the page, cut by its ancestors' windows; empty windows dropped. */
function visibleWindows(modules: ModuleInfo[], fps: number, frames: number): Window[] {
  const byId = new Map<string, Window>();
  const windows: Window[] = [];
  for (const mount of modules) {
    const parent = mount.parentId === null ? undefined : byId.get(mount.parentId);
    const window = {
      mount,
      first: Math.max(Math.round(mount.start * fps), parent?.first ?? 0),
      end: Math.min(Math.round(mount.end * fps), parent?.end ?? frames),
    };
    byId.set(mount.id, window);
    if (window.end > window.first) windows.push(window);
  }
  return windows;
}

/**
 * The path of the module painted on top on `frame`. Mounts are in tree
 * order, parents before children and later siblings on top of earlier ones,
 * so that is the last one showing.
 */
function moduleAt(windows: Window[], frame: number): ModuleInfo | undefined {
  return windows.findLast((window) => frame >= window.first && frame < window.end)?.mount;
}

function isWithin(mount: ModuleInfo, scope: string, modules: ModuleInfo[]): boolean {
  let current: ModuleInfo | undefined = mount;
  while (current !== undefined) {
    if (current.id === scope) return true;
    const parentId: string | null = current.parentId;
    current = parentId === null ? undefined : modules.find((other) => other.id === parentId);
  }
  return false;
}

function sorted(values: Iterable<number>): number[] {
  return [...values].sort((a, b) => a - b);
}
