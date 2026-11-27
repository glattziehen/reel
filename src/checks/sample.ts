import { firstFrameAtOrAfter, framesOf } from "../runtime/frames.ts";
import type { ModuleInfo } from "../runtime/index.ts";

export type SampleOptions = {
  /** Uniform samples per second, at most the fps; default 4. */
  samples?: number;
  /** Exactly these times instead of the grid; excludes `samples` and `range`. */
  at?: number[];
  /** Only grid times in `[from, to)`, plus the first frame in it. */
  range?: [number, number];
  /** More times for the grid (`expect` times), kept to the range; ignored with `at`. */
  extra?: number[];
};

export const SAMPLES_PER_SECOND = 4;

/**
 * The times `check` samples, ascending. Either exactly `at`, or the grid:
 * `samples` per second and each module's first, middle and last visible
 * frame, kept to `range` when given, plus the range's first frame. Every time
 * is a frame time `n / fps` (the frame on screen at the requested time), so a
 * sample shows exactly a frame `render` produces. Work is bounded by the
 * frames in the range, whatever the rate.
 */
export function sampleTimes(
  duration: number,
  fps: number,
  modules: ModuleInfo[],
  options: SampleOptions = {},
): number[] {
  const total = framesOf(duration, fps);
  const frames = new Set<number>();
  if (options.at !== undefined) {
    if (options.samples !== undefined || options.range !== undefined) {
      throw new Error("--at gives exact times; it cannot be combined with --samples or --range");
    }
    for (const t of options.at) {
      if (!(t >= 0 && t < total / fps)) {
        throw new Error(`--at ${t} lies outside the module's ${total / fps} s`);
      }
      frames.add(frameAt(t, fps));
    }
    return [...frames].sort((a, b) => a - b).map((frame) => frame / fps);
  }
  const rate = options.samples ?? SAMPLES_PER_SECOND;
  if (!(rate > 0 && rate <= fps)) {
    throw new Error(
      `--samples must be more than 0 and at most the fps (${fps}: every frame), got ${rate}`,
    );
  }
  const [from, to] = options.range ?? [0, Infinity];
  const first = firstFrameAtOrAfter(from, fps);
  const end = Math.min(total, to === Infinity ? total : firstFrameAtOrAfter(to, fps));
  if (end <= first) {
    throw new Error(`--range ${from},${to} holds no frames of the module's ${total / fps} s`);
  }
  // k / rate for the k whose frames lie in [first, end); rate <= fps keeps the count within the frames.
  for (let k = Math.ceil((first / fps) * rate - 1e-9); ; k++) {
    const frame = frameAt(k / rate, fps);
    if (frame >= end) break;
    if (frame >= first) frames.add(frame);
  }
  frames.add(first);
  for (const t of options.extra ?? []) {
    const frame = frameAt(t, fps);
    if (frame >= first && frame < end) frames.add(frame);
  }
  for (const window of visibleWindows(modules, fps, total)) {
    for (const frame of [
      window.first,
      window.first + Math.floor((window.end - window.first) / 2),
      window.end - 1,
    ]) {
      if (frame >= first && frame < end) frames.add(frame);
    }
  }
  return [...frames].sort((a, b) => a - b).map((frame) => frame / fps);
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
