import type { FrameSpan } from "../render/encode.ts";

export type SampleOptions = {
  /** Uniform samples per second, more than 0 and at most the fps; default 4. */
  samples?: number;
  /** Exactly these frames, counted from the scope's first; excludes `samples` and `range`. */
  at?: number[];
  /** Only grid frames in `[a, b]`, counted from the scope's first, plus frame `a`. */
  range?: [number, number];
};

const SAMPLES_PER_SECOND = 4;

/**
 * The frames `check` samples, in the video's frames, ascending. Either
 * exactly `at`, or the grid: `samples` per second from the scope's first
 * frame, and the first, middle and last frame of the scope and of each clip
 * on screen (`windows`),
 * kept to the scope and to `range` when given, plus the range's first frame.
 * Work is bounded by the frames in the range, whatever the rate.
 */
export function sampleFrames(
  scope: FrameSpan,
  fps: number,
  windows: FrameSpan[],
  options: SampleOptions = {},
): number[] {
  const length = scope.end - scope.first;
  const frames = new Set<number>();
  if (options.at !== undefined) {
    if (options.samples !== undefined || options.range !== undefined) {
      throw new Error("--at gives exact frames; it cannot be combined with --samples or --range");
    }
    for (const frame of options.at) {
      if (frame >= length) {
        throw new Error(`--at ${frame} lies past the last frame, ${length - 1}`);
      }
      frames.add(scope.first + frame);
    }
    return [...frames].sort((a, b) => a - b);
  }
  // Below 4 fps the default is every frame; an explicit rate must fit the fps.
  const rate = options.samples ?? Math.min(SAMPLES_PER_SECOND, fps);
  if (!(rate > 0 && rate <= fps)) {
    throw new Error(
      `--samples must be more than 0 and at most the fps (${fps}: every frame), got ${rate}`,
    );
  }
  const [from, to] = options.range ?? [0, length - 1];
  if (to >= length) {
    throw new Error(`--range ${from}-${to} ends after the last frame, ${length - 1}`);
  }
  const first = scope.first + from;
  const end = scope.first + to + 1;
  // Grid frames k · fps / rate whose frames lie in [first, end); rate <= fps keeps the count within the frames.
  for (let k = Math.ceil((from * rate) / fps - 1e-9); ; k++) {
    const frame = scope.first + Math.floor((k * fps) / rate + 1e-9);
    if (frame >= end) break;
    if (frame >= first) frames.add(frame);
  }
  frames.add(first);
  // The scope itself is a window: a video without clips is sampled to its end.
  for (const window of [scope, ...windows]) {
    for (const frame of [
      window.first,
      window.first + Math.floor((window.end - window.first) / 2),
      window.end - 1,
    ]) {
      if (frame >= first && frame < end) frames.add(frame);
    }
  }
  return [...frames].sort((a, b) => a - b);
}
