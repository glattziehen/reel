// `reel frames --at <f> --crop x,y,w,h`: one region of a frame, captured on
// its own and enlarged, so a caption or a chart label too small to read on a
// whole frame (vision models shrink large images) is legible.

import type { Rect } from "../runtime/probe.ts";
import { SHEET_BUDGET } from "./sheets.ts";

/** Largest enlargement: a 16 px caption becomes 64 px; more adds pixels, not legibility. */
const MAX_ZOOM = 4;

/** The region a crop captures, in video pixels, and the scale it is captured at. */
export type Crop = Rect & { scale: number };

/**
 * The part of `rect` on the canvas, captured at the largest scale up to
 * `MAX_ZOOM` that keeps the image within a sheet's pixel budget. A rect that
 * reaches past an edge is clamped rather than refused: a finding's `rect` on
 * an element partly off the frame still names what shows. One with no pixel
 * on the canvas throws.
 */
export function cropRegion(rect: Rect, canvas: { width: number; height: number }): Crop {
  const x = Math.max(0, rect.x);
  const y = Math.max(0, rect.y);
  const w = Math.min(canvas.width, rect.x + rect.w) - x;
  const h = Math.min(canvas.height, rect.y + rect.h) - y;
  if (w <= 0 || h <= 0) {
    throw new Error(
      `--crop ${rect.x},${rect.y},${rect.w},${rect.h} lies outside the ${canvas.width}×${canvas.height} frame`,
    );
  }
  return { x, y, w, h, scale: Math.min(MAX_ZOOM, Math.sqrt(SHEET_BUDGET / (w * h))) };
}

/**
 * `crop-45-200-100-1000x800.png`: the frame, then the region's corner and
 * size, so crops of other frames or regions never share a file, nor one with
 * `frame-<n>.png`. With `--scene`, `crop-intro-45-…`.
 */
export function cropFile(frame: number, crop: Crop, scene: string | undefined): string {
  const name = scene === undefined ? `${frame}` : `${encodeURIComponent(scene)}-${frame}`;
  return `crop-${name}-${crop.x}-${crop.y}-${crop.w}x${crop.h}.png`;
}
