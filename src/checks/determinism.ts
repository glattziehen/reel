import { finding, type Observation } from "./findings.ts";
import { differingRect } from "./png.ts";
import type { ScreenWindow } from "./sample.ts";

/**
 * Where the page goes before it arrives at sample `t` a second time; the
 * sweep compares that capture with `t` sought straight on a freshly loaded
 * page, which is the forward path from the start. The visits are:
 * - a frame before the module on screen at `t` (the frame before its first,
 *   or frame 0), so the page has played through earlier time;
 * - then a frame after it (the frame after its last, or the last frame), so
 *   the page has passed every tween up to there and arrives at `t` backwards
 *   and, when another module follows, from inside that module, which hides
 *   this one and shows it again.
 * Seeks without a capture are cheap.
 */
export function arrivalPath(
  t: number,
  fps: number,
  total: number,
  windows: ScreenWindow[],
): number[] {
  const frame = Math.round(t * fps);
  const leaf = leafAt(frame, total, windows);
  const path: number[] = [];
  const earlier = leaf.first > 0 ? leaf.first - 1 : 0;
  if (earlier < frame) path.push(earlier);
  const later = leaf.end < total ? leaf.end : total - 1;
  if (later > frame) path.push(later);
  return path.map((n) => n / fps);
}

/**
 * `nondeterministic_frame` when the two captures of sample `t` differ, in the
 * module on screen at `t`, with the bounding rect of the differing pixels.
 */
export function compareFrames(
  t: number,
  straight: Buffer,
  arrived: Buffer,
  fps: number,
  total: number,
  windows: ScreenWindow[],
): Observation[] {
  const rect = differingRect(straight, arrived);
  if (rect === undefined) return [];
  const { path } = leafAt(Math.round(t * fps), total, windows);
  return [
    {
      ...finding("nondeterministic_frame", {
        file: path === "" ? "scene.js" : `${path}/scene.js`,
        rect,
        message:
          "the frame is not a function of t: seeking straight to it on a fresh page and arriving at it after other times give different pixels",
        fix: "draw everything from t alone: never tween one property with two overlapping tweens (a from() entrance over a drift, say), and keep no state between seeks",
      }),
      t,
    },
  ];
}

/**
 * The deepest mount on screen at `frame`. Windows are listed parents first,
 * depth first, so the last one that holds the frame is the deepest.
 */
function leafAt(frame: number, total: number, windows: ScreenWindow[]) {
  const window = windows.findLast((one) => one.first <= frame && frame < one.end);
  return window === undefined
    ? { path: "", first: 0, end: total }
    : { path: window.module.path, first: window.first, end: window.end };
}
