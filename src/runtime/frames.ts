// Frame arithmetic the CLI and the page share. Type imports only and no side
// effects, so both bundles can use it.
import type { ClipInfo } from "./index.ts";

/** Frames `[first, end)` of the video. */
export type Window = { first: number; end: number };

/**
 * Frames a command captures: those of `grid` inside `[first, end)`. A grid
 * has sample `i` at `origin + i × fps / rate`; without one, every whole
 * frame is a sample. A render at another rate than the video's fps has a
 * grid: at twice it, frames 0, 0.5, 1, … Every user of a sample computes it
 * with `sampleAt` from its index, so a sample on a whole frame is exactly it.
 */
export type Samples = Window & { grid?: Grid };

/** Samples at `origin + i × fps / rate`: `fps` the video's, `rate` the output's, both whole. */
export type Grid = { origin: number; fps: number; rate: number };

const WHOLE_FRAMES: Grid = { origin: 0, fps: 1, rate: 1 };

/**
 * Indices `[from, to)` of the samples inside `samples`. Window edges and the
 * origin are whole frames, so each bound is one division of whole numbers.
 */
export function sampleIndices(samples: Samples): { from: number; to: number } {
  const { origin, fps, rate } = samples.grid ?? WHOLE_FRAMES;
  const from = Math.ceil(((samples.first - origin) * rate) / fps);
  const to = Math.ceil(((samples.end - origin) * rate) / fps);
  return { from, to: Math.max(from, to) };
}

/** The frame of sample `index`. */
export function sampleAt(samples: Samples, index: number): number {
  const { origin, fps, rate } = samples.grid ?? WHOLE_FRAMES;
  return origin + (index * fps) / rate;
}

/** The index of the sample at `frame`, which must be one. */
export function sampleIndex(samples: Samples, frame: number): number {
  const { origin, fps, rate } = samples.grid ?? WHOLE_FRAMES;
  return Math.round(((frame - origin) * rate) / fps);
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
 * Index of the frame an animated image shows `s` seconds after its clip's
 * first frame: it loops, or with `hold` plays once and keeps its last
 * frame. `pts` and `end` are as for `sourceFrameAt`, from 0; before 0 it
 * shows its first frame.
 */
export function loopFrameAt(pts: readonly number[], end: number, s: number, hold: boolean): number {
  const from = Math.max(0, s);
  const t = hold ? from : from - end * Math.floor((from + TIME_EPSILON) / end);
  return Math.max(0, sourceFrameAt(pts, end, t, true));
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

/**
 * Frame numbers given on the command line, resolved in a scope of `length`
 * frames: a negative one counts from the end, -1 the last, so the last frame
 * can be named without knowing the length. Throws, naming `flag` and the
 * scope (`of`, such as ` of "intro"`), when one lies outside.
 */
export function fromEnd(
  frames: readonly number[],
  length: number,
  flag: string,
  of = "",
): number[] {
  const resolved = frames.map((frame) => resolve(frame, length));
  const past = frames.filter((_, i) => resolved[i]! >= length);
  if (past.length > 0) {
    throw new Error(`${flag} ${past.join(",")} lies past the last frame${of}, ${length - 1}`);
  }
  const before = frames.filter((_, i) => resolved[i]! < 0);
  if (before.length > 0) {
    throw new Error(
      `${flag} ${before.join(",")} lies before the first frame${of}, ${-length} from the end`,
    );
  }
  return resolved;
}

/** An inclusive `--range`, resolved as `fromEnd`; throws when it leaves the scope or ends before it starts. */
export function rangeFromEnd(
  range: readonly [number, number],
  length: number,
  of = "",
): [number, number] {
  const given = `--range ${range[0]}-${range[1]}`;
  const from = resolve(range[0], length);
  const to = resolve(range[1], length);
  if (to >= length) throw new Error(`${given} ends after the last frame${of}, ${length - 1}`);
  if (from < 0) {
    throw new Error(`${given} starts before the first frame${of}, ${-length} from the end`);
  }
  if (to < 0) throw new Error(`${given} ends before the first frame${of}, ${-length} from the end`);
  if (to < from) throw new Error(`${given} ends before it starts: ${from}-${to}`);
  return [from, to];
}

/**
 * Frames in an inclusive range, when known before the scope is: not when one
 * end counts from the end and the other does not.
 */
export function rangeLength([from, to]: readonly [number, number]): number | undefined {
  return from < 0 === to < 0 ? to - from + 1 : undefined;
}

function resolve(frame: number, length: number): number {
  return frame < 0 ? length + frame : frame;
}
