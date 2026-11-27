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
