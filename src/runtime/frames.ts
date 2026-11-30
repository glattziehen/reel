// Frame arithmetic the CLI and the page share. Type imports only and no side
// effects, so both bundles can use it.
import type { ClipInfo } from "./index.ts";

/** Frames `[first, end)` of the video. */
export type Window = { first: number; end: number };

/**
 * Frames a command captures: `first`, then every `step` frames while below
 * `end`. `step` is 1 unless a render samples the video at another rate than
 * its fps: 0.5 at twice it, so frames 0, 0.5, 1, … are captured.
 */
export type Samples = Window & { step?: number };

/**
 * Samples closer than this to a window's edge count as on it: `n * step`
 * and a whole frame differ by float error only.
 */
const SAMPLE_EPSILON = 1e-9;

/** How many samples `samples` holds. */
export function sampleCount(samples: Samples): number {
  const step = samples.step ?? 1;
  return Math.max(0, Math.ceil((samples.end - samples.first) / step - SAMPLE_EPSILON));
}

/** The samples of `samples` inside `window`, starting on the first of them; empty when none. */
export function samplesIn(samples: Samples, window: Window): Samples {
  const step = samples.step ?? 1;
  const skipped = Math.max(0, Math.ceil((window.first - samples.first) / step - SAMPLE_EPSILON));
  const first = samples.first + skipped * step;
  const end = Math.min(samples.end, window.end);
  return { first, end: Math.max(first, end), step };
}

/** The last sample of `samples`, which must hold one. */
export function lastSample(samples: Samples): number {
  return samples.first + (sampleCount(samples) - 1) * (samples.step ?? 1);
}

/**
 * The frames on which each clip shows: its own `[start, start + frames)` cut
 * by every ancestor's window and by the video's `[0, frames)`.
 */
export function clipWindows(clips: readonly ClipInfo[], frames: number): Map<string, Window> {
  const windows = new Map<string, Window>();
  const video: Window = { first: 0, end: frames };
  // Parents come before children, so a parent's window is always ready.
  for (const clip of clips) {
    const outer = clip.parentId === null ? video : windows.get(clip.parentId)!;
    windows.set(clip.id, {
      first: Math.max(outer.first, clip.start),
      end: Math.min(outer.end, clip.start + clip.frames),
    });
  }
  return windows;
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
 * before the first frame, and from `end` on unless `hold` keeps the last.
 */
export function sourceFrameAt(
  pts: readonly number[],
  end: number,
  s: number,
  hold = false,
): number {
  if (s + TIME_EPSILON >= end) return hold ? pts.length - 1 : -1;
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
 * A medium's placement in its file: seconds from the `#t=` fragment, the
 * rate (`data-speed`, source seconds per second of video) and whether it
 * holds its end (`data-hold`).
 */
export type Trim = { offset: number; end?: number; speed: number; hold: boolean };

/**
 * Where a medium's sound or picture plays on video frame `frame`, or
 * `undefined` when it does not: before its clip's first frame `start`,
 * outside the clip's `window`, or from the fragment's end on. A medium that
 * holds stays at the fragment's end; past the file's end is the caller's.
 */
export function sourceTime(
  frame: number,
  start: number,
  window: Window,
  trim: Trim,
  fps: number,
): number | undefined {
  if (frame < window.first || frame >= window.end || frame < start) return undefined;
  const s = trim.offset + ((frame - start) * trim.speed) / fps;
  if (trim.end === undefined || s + TIME_EPSILON < trim.end) return s;
  return trim.hold ? trim.end : undefined;
}

/**
 * The media fragment of a URL (`#t=4`, `#t=4,9`, `#t=npt:0:04,0:09.5`,
 * `#t=,9`): start and optional end in seconds. `undefined` when the
 * fragment has a `t` that is not a valid time range; `{ offset: 0 }` when it
 * has none.
 */
export function parseTrim(hash: string): { offset: number; end?: number } | undefined {
  const fields = new URLSearchParams(hash.replace(/^#/, ""));
  const value = fields.get("t");
  if (value === null) return { offset: 0 };
  const match = /^(?:npt:)?([^,]*)(?:,(.*))?$/.exec(value);
  // `#t=` and `#t=,` name no time at all.
  if (match === null || (match[1] === "" && !match[2])) return undefined;
  const offset = match[1] === "" ? 0 : clockTime(match[1]!);
  const end = match[2] === undefined ? undefined : clockTime(match[2]);
  if (offset === undefined || (match[2] !== undefined && (end === undefined || end <= offset))) {
    return undefined;
  }
  return end === undefined ? { offset } : { offset, end };
}

/** Seconds of `12.5`, `1:02.5` or `0:01:02.5`; `undefined` otherwise. */
function clockTime(text: string): number | undefined {
  const match = /^(?:(?:(\d+):)?([0-5]?\d):)?(\d+(?:\.\d*)?|\.\d+)$/.exec(text);
  if (match === null) return undefined;
  const [, hours = "0", minutes, seconds] = match;
  if (minutes !== undefined && Number(seconds) >= 60) return undefined;
  const time = Number(hours) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds);
  // Hundreds of digits parse as Infinity, which no file reaches.
  return Number.isFinite(time) ? time : undefined;
}

/**
 * The nearest rate a browser plays natively: Chromium throws outside
 * 1/16–16. Outside it the picture plays at the limit and drift corrections
 * keep it at the right frame.
 */
export function nativeRate(speed: number): number {
  return Math.min(16, Math.max(1 / 16, speed));
}
