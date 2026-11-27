// Frame arithmetic the CLI and the page share. No imports and no side effects,
// so both bundles can use it.

/**
 * The smallest frame `n` with `n / fps >= t`: also the number of frames whose
 * time lies before `t`. Multiplication only estimates it; comparing the same
 * `n / fps` the capture uses decides it exactly, so float error never adds or
 * drops a frame.
 */
export function firstFrameAtOrAfter(t: number, fps: number): number {
  const estimate = Math.floor(t * fps);
  // Beyond 2^53, n - 1 === n and the search below would not end.
  if (!Number.isSafeInteger(estimate + 1)) {
    throw new Error(`${t} s at ${fps} fps is more frames than reel can count`);
  }
  let frame = Math.max(0, estimate);
  while (frame / fps < t) frame++;
  while (frame > 0 && (frame - 1) / fps >= t) frame--;
  return frame;
}

/** Frames a module of `duration` seconds renders alone: those with `n / fps` in `[0, duration)`, at least 1. */
export function framesOf(duration: number, fps: number): number {
  return Math.max(1, firstFrameAtOrAfter(duration, fps));
}

/**
 * Seconds closer than this count as equal when a frame time meets a source
 * timestamp: `n / fps` and a container's rational timestamps differ by float
 * error only.
 */
const TIME_EPSILON = 1e-6;

/**
 * Index of the source frame a player shows at source time `s`: the last one
 * whose timestamp is at or before `s`. `pts` are the source's frame times in
 * seconds from its start, ascending; `end` is when its last frame stops. -1
 * before the first frame and from `end` on.
 */
export function sourceFrameAt(pts: readonly number[], end: number, s: number): number {
  if (s + TIME_EPSILON >= end) return -1;
  let low = 0;
  let high = pts.length;
  // First index whose timestamp lies after s.
  while (low < high) {
    const mid = (low + high) >> 1;
    if (pts[mid]! <= s + TIME_EPSILON) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}

/**
 * Source time a clip shows on module frame `n`: the clip's first frame is
 * the first module frame at or after `start`, and shows the source at
 * `offset`; each later frame advances one frame interval. `undefined` before
 * the clip starts.
 */
export function clipSourceTime(
  n: number,
  start: number,
  offset: number,
  fps: number,
): number | undefined {
  const first = firstFrameAtOrAfter(start, fps);
  return n < first ? undefined : offset + (n - first) / fps;
}

/** The frame nearest `t`, as `snapshot` and `inspect` move a requested time; never below 0. */
export function nearestFrame(t: number, fps: number): number {
  return Math.max(0, Math.round(t * fps));
}
