// Which base frame each sampled working frame is compared with.
import { framesOf } from "../runtime/frames.ts";
import type { ModuleInfo } from "../runtime/index.ts";
import { frameAt, visibleWindows } from "../checks/sample.ts";

/** What a booted page says about its module tree; enough to place frames. */
export type PageInfo = { duration: number; fps: number; modules: ModuleInfo[] };

/**
 * The base frame to compare with each working frame, or `undefined` when the
 * base shows nothing that corresponds. A frame is paired through a mount on
 * screen in both trees, at the same time local to that mount, so a module
 * that only moved in time (an earlier chapter got longer) is compared with
 * itself rather than with whatever the base showed at the same absolute time.
 * Mounts are tried deepest first: the innermost modules on screen, those
 * without edited files before edited ones, then their ancestors up to the
 * rendered module, whose local time is absolute time. The first that is on
 * screen at the mapped base time decides.
 */
export function pairFrames(
  work: PageInfo,
  base: PageInfo | undefined,
  frames: number[],
  isEdited: (module: ModuleInfo) => boolean,
): (number | undefined)[] {
  if (base === undefined) return frames.map(() => undefined);
  const workWindows = visibleWindows(work.modules, work.fps, framesOf(work.duration, work.fps));
  const baseWindows = new Map(
    visibleWindows(base.modules, base.fps, framesOf(base.duration, base.fps)).map((window) => [
      window.module.id,
      window,
    ]),
  );
  const depth = depths(work.modules);
  return frames.map((frame) => {
    const shown = workWindows.filter((window) => window.first <= frame && frame < window.end);
    const parents = new Set(shown.map((window) => window.module.parentId));
    const leaves = shown.filter((window) => !parents.has(window.module.id));
    const inner = [
      ...leaves.filter((window) => !isEdited(window.module)),
      ...leaves.filter((window) => isEdited(window.module)),
    ];
    const outer = shown
      .filter((window) => parents.has(window.module.id))
      .sort((a, b) => depth.get(b.module.id)! - depth.get(a.module.id)!);
    for (const window of [...inner, ...outer]) {
      const counterpart = baseWindows.get(window.module.id);
      if (counterpart === undefined) continue;
      const local = (frame - Math.round(window.module.start * work.fps)) / work.fps;
      const baseFrame = Math.round(counterpart.module.start * base.fps) + frameAt(local, base.fps);
      if (counterpart.first <= baseFrame && baseFrame < counterpart.end) return baseFrame;
    }
    return undefined;
  });
}

function depths(modules: ModuleInfo[]): Map<string, number> {
  const depth = new Map<string, number>();
  for (const module of modules) {
    depth.set(module.id, module.parentId === null ? 0 : depth.get(module.parentId)! + 1);
  }
  return depth;
}
