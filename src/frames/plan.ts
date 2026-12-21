import type { VideoInfo } from "../browser/session.ts";
import type { Rect } from "../runtime/probe.ts";
import { cropRegion } from "./crop.ts";
import { scopeOf, scopeRange, spread, Timeline, videoFrames } from "./pick.ts";
import { captureScale } from "./sheets.ts";

export type FrameSelection = {
  /** Frames to show, counted from the scope's first; negative ones from its end (-1 the last). */
  at?: number[];
  /** `count` frames spread over `[from, to]`, counted as `at`. */
  range?: { from: number; to: number; count: number };
  /** Add a strip across every cut. */
  cuts: boolean;
  /** Write only this region of each `at` frame, in video pixels, enlarged; no sheets. */
  crop?: Rect;
  /** Name of the clip to look at alone, with frame numbers local to it. */
  scene?: string;
};

/** Resolve clip-relative requests to distinct video frames and the scale each needs. */
export function planFrames(info: Omit<VideoInfo, "media">, options: FrameSelection) {
  const { range } = options;
  const chosen = options.at !== undefined || range !== undefined;
  const scope = scopeOf(info, options.scene);
  const timeline = new Timeline(info);
  // The range is resolved and checked before its frames are listed: --count may be huge.
  let spreadFrames: number[] = [];
  if (range !== undefined) {
    const [from, to] = scopeRange(scope, [range.from, range.to]);
    spreadFrames = spread(scope.first + from, scope.first + to, range.count);
  }
  const grid = chosen
    ? [...videoFrames(scope, options.at ?? [], "--at"), ...spreadFrames]
    : timeline.overview(scope);
  const gridFrames = [...new Set(grid)].sort((a, b) => a - b);
  const strips = options.cuts ? timeline.cuts(scope) : [];
  const crop = options.crop === undefined ? undefined : cropRegion(options.crop, info);
  const still = crop === undefined && gridFrames.length === 1 ? gridFrames[0] : undefined;

  // Each frame is captured once, at the largest size a sheet shows it;
  // a sheet's browser scales it down to the tile.
  const scales = new Map<number, number>();
  const need = (frame: number, scale: number) =>
    scales.set(frame, Math.max(scales.get(frame) ?? 0, scale));
  const gridScale =
    crop?.scale ?? (still !== undefined ? 1 : captureScale("frames", info.width, info.height));
  for (const frame of gridFrames) need(frame, gridScale);
  const cutScale = captureScale("cuts", info.width, info.height);
  for (const strip of strips) for (const frame of strip.frames) need(frame, cutScale);
  return { scope, timeline, gridFrames, strips, still, crop, captures: [...scales.entries()] };
}
