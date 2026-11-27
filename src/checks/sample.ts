import { firstFrameAtOrAfter, framesOf } from "../runtime/frames.ts";
import type { ModuleInfo } from "../runtime/index.ts";

export type SampleOptions = {
  /** Uniform samples per second; default 4. */
  samples?: number;
  /** Exactly these times instead of the grid. */
  at?: number[];
  /** Only times in `[from, to)`. */
  range?: [number, number];
};

export const SAMPLES_PER_SECOND = 4;

/**
 * The times `check` samples, ascending: `samples` per second, plus each
 * module's first, middle and last visible frame; or exactly `at`. Every time
 * is a frame time `n / fps` (the frame on screen at the requested time), so
 * a sample shows exactly a frame `render` produces. `range` keeps the times in
 * `[from, to)` and adds the first frame in it.
 */
export function sampleTimes(
  duration: number,
  fps: number,
  modules: ModuleInfo[],
  options: SampleOptions = {},
): number[] {
  const total = framesOf(duration, fps);
  const [from, to] = options.range ?? [0, Infinity];
  const frames = new Set<number>();
  if (options.at !== undefined) {
    for (const t of options.at) {
      if (!(t >= 0 && t < total / fps)) {
        throw new Error(`--at ${t} lies outside the module's ${total / fps} s`);
      }
      frames.add(frameAt(t, fps));
    }
  } else {
    const rate = options.samples ?? SAMPLES_PER_SECOND;
    for (let k = 0; k / rate < total / fps; k++) frames.add(frameAt(k / rate, fps));
    for (const { first, end } of visibleWindows(modules, fps, total)) {
      frames.add(first);
      frames.add(first + Math.floor((end - first) / 2));
      frames.add(end - 1);
    }
    if (options.range !== undefined) frames.add(firstFrameAtOrAfter(from, fps));
  }
  const times = [...frames]
    .filter((frame) => frame < total)
    .sort((a, b) => a - b)
    .map((frame) => frame / fps)
    .filter((t) => t >= from && t < to);
  if (times.length === 0) {
    throw new Error(`--range ${from},${to} holds no frames of the module's ${total / fps} s`);
  }
  return times;
}

/** The frame on screen at time `t`: the last `n` with `n / fps <= t`. */
export function frameAt(t: number, fps: number): number {
  const frame = firstFrameAtOrAfter(t, fps);
  return frame / fps > t ? frame - 1 : frame;
}

/** A mount's frames `[first, end)` on screen. */
export type ScreenWindow = { module: ModuleInfo; first: number; end: number };

/**
 * Each mount's frames on screen: its own window, cut by its ancestors'
 * windows and the rendered module's frames, in the order of `modules`. Mounts
 * that are never on screen are left out.
 */
export function visibleWindows(modules: ModuleInfo[], fps: number, total: number): ScreenWindow[] {
  const windows = new Map<string, ScreenWindow>();
  // Parents come before children in `modules`.
  for (const module of modules) {
    const parent =
      module.parentId === null ? { first: 0, end: total } : windows.get(module.parentId);
    if (parent === undefined) continue;
    const first = Math.max(parent.first, Math.round(module.start * fps));
    const end = Math.min(parent.end, Math.round(module.end * fps));
    if (end > first) windows.set(module.id, { module, first, end });
  }
  return [...windows.values()];
}
