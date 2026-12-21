// Which frames a sheet shows and how each is labelled: pure arithmetic on
// the page's clips, in frames of the video. A scope is the video, or the
// clip `--scene` names, whose frames the CLI counts from its first.

import type { VideoInfo } from "../browser/session.ts";
import { clipWindows, fromEnd, rangeFromEnd, type Window } from "../runtime/frames.ts";
import type { ClipInfo } from "../runtime/index.ts";

type Info = Pick<VideoInfo, "fps" | "frames" | "clips">;

/** The frames a command works on: `[first, end)` of the video, and the clip `--scene` names. */
export type Scope = Window & { clip?: ClipInfo };

/** A boundary where some clip starts or ends, and the frames around it. */
type Cut = {
  /** First frame after the cut. */
  frame: number;
  /** Named clips whose last frame is just before the cut, and those whose first frame is at it. */
  ends: string[];
  starts: string[];
  frames: number[];
};

/** "Early": this far in, so an entrance has mostly played; as far before the end for "late". */
const SETTLE_SECONDS = 0.5;
/** A cut strip reaches this far to each side of the cut. */
const STRIP_SECONDS = 0.2;

/** The clip named `name`; throws, listing the names there are, when none is. */
export function clipNamed(clips: ClipInfo[], name: string): ClipInfo {
  const clip = clips.find((one) => one.name === name);
  if (clip !== undefined) return clip;
  const names = clips.flatMap((one) => (one.name === undefined ? [] : [one.name]));
  throw new Error(
    `no clip is named "${name}"; named clips: ${names.length > 0 ? names.join(", ") : "none"}`,
  );
}

/**
 * The video's frames to render: all of them, those of the clip named
 * `scene` (its window cut by its ancestors' and the video's), and of those
 * the inclusive `range`, counted from the first (negative: from the end). Throws when the scene does
 * not exist or the range lies outside it.
 */
export function frameSpan(
  info: Pick<VideoInfo, "frames" | "clips">,
  range?: [number, number],
  scene?: string,
): Window {
  const scope = scopeOf(info, scene);
  if (range === undefined) return { first: scope.first, end: scope.end };
  const [from, to] = scopeRange(scope, range);
  return { first: scope.first + from, end: scope.first + to + 1 };
}

/** The video, or the clip named `scene`, clipped to the ancestors that show it. */
export function scopeOf(info: Pick<Info, "frames" | "clips">, scene?: string): Scope {
  if (scene === undefined) return { first: 0, end: info.frames };
  const clip = clipNamed(info.clips, scene);
  const window = clipWindows(info.clips, info.frames).get(clip.id)!;
  if (window.end <= window.first) throw new Error(`clip "${scene}" never shows`);
  return { ...window, clip };
}

/**
 * The video's frame for each of `frames`, counted from the scope's first, or
 * from its end when negative (-1 the last); throws, naming `flag`, when one
 * lies outside the scope.
 */
export function videoFrames(scope: Scope, frames: number[], flag: string): number[] {
  return fromEnd(frames, scope.end - scope.first, flag, scopeName(scope)).map(
    (frame) => scope.first + frame,
  );
}

/** An inclusive range in the scope, resolved as `videoFrames` and counted from the scope's first. */
export function scopeRange(scope: Scope, range: [number, number]): [number, number] {
  return rangeFromEnd(range, scope.end - scope.first, scopeName(scope));
}

function scopeName(scope: Scope): string {
  return scope.clip === undefined ? "" : ` of "${scope.clip.name}"`;
}

/** `count` frames spread evenly over `[from, to]`, both ends included; at most every frame of it. */
export function spread(from: number, to: number, count: number): number[] {
  const n = Math.min(count, to - from + 1);
  if (n === 1) return [from];
  return unique(
    Array.from({ length: n }, (_, i) => from + Math.round((i * (to - from)) / (n - 1))),
  );
}

/** Each clip that shows on some frame, with its frames cut by its ancestors' and the video's. */
export function shownWindows(info: Pick<Info, "clips" | "frames">): Map<string, Window> {
  return new Map(
    [...clipWindows(info.clips, info.frames)].filter(([, window]) => window.end > window.first),
  );
}

/**
 * The video's clips indexed once, for a command that picks and labels many
 * frames: a video of a thousand clips is planned in milliseconds.
 */
export class Timeline {
  readonly info: Info;
  /** See `shownWindows`. */
  readonly windows: Map<string, Window>;
  private readonly byId = new Map<string, ClipInfo>();
  private readonly children = new Map<string, ClipInfo[]>();

  constructor(info: Info) {
    this.info = info;
    this.windows = shownWindows(info);
    for (const clip of info.clips) {
      this.byId.set(clip.id, clip);
      if (clip.parentId !== null) {
        const siblings = this.children.get(clip.parentId) ?? [];
        siblings.push(clip);
        this.children.set(clip.parentId, siblings);
      }
    }
  }

  /**
   * The overview: every named clip in the scope early, at its middle and
   * late, and the scope itself the same way. A frame that shows a named clip
   * inside the one it was taken for is left to that inner clip, so a
   * parent's middle never lands on a child's cut and frames are not repeated.
   */
  overview(scope: Scope): number[] {
    const entries: { window: Window; inner: Window[] }[] = [];
    // Returns the windows of the named clips at or under `clip`, and records an entry for each named one.
    const walk = (clip: ClipInfo): Window[] => {
      const inner = (this.children.get(clip.id) ?? []).flatMap(walk);
      const window = this.windows.get(clip.id);
      if (window === undefined || clip.name === undefined) return inner;
      entries.push({ window, inner });
      return [window, ...inner];
    };
    const tops =
      scope.clip === undefined
        ? this.info.clips.filter((clip) => clip.parentId === null)
        : (this.children.get(scope.clip.id) ?? []);
    const named = tops.flatMap(walk);
    entries.push({ window: scope, inner: named });
    const frames: number[] = [];
    for (const { window, inner } of entries) {
      const length = window.end - window.first;
      const settle = Math.min(Math.round(SETTLE_SECONDS * this.info.fps), Math.floor(length / 4));
      // The late frame shows a staggered reveal complete, before an exit starts.
      for (const frame of [
        window.first + settle,
        window.first + Math.floor(length / 2),
        window.end - 1 - settle,
      ]) {
        if (!inner.some((other) => shows(other, frame))) frames.push(frame);
      }
    }
    return unique(frames);
  }

  /**
   * Every frame inside the scope where a clip that shows, named or not,
   * starts or ends, a transition's overlap included, with the frames around
   * it that lie in the scope.
   */
  cuts(scope: Scope): Cut[] {
    const ends = new Map<number, string[]>();
    const starts = new Map<number, string[]>();
    const add = (map: Map<number, string[]>, frame: number, name: string | undefined) => {
      const names = map.get(frame) ?? [];
      if (name !== undefined) names.push(name);
      map.set(frame, names);
    };
    for (const [id, window] of this.windows) {
      const name = this.byId.get(id)!.name;
      add(starts, window.first, name);
      add(ends, window.end, name);
    }
    const boundaries = unique([...starts.keys(), ...ends.keys()]).filter(
      (frame) => frame > scope.first && frame < scope.end,
    );
    const strip = Math.max(1, Math.round(STRIP_SECONDS * this.info.fps));
    return boundaries.map((frame) => ({
      frame,
      ends: ends.get(frame) ?? [],
      starts: starts.get(frame) ?? [],
      frames: unique(
        [frame - strip, frame - 1, frame, frame + 1, frame + strip].filter(
          (n) => n >= scope.first && n < scope.end,
        ),
      ),
    }));
  }

  /**
   * `f45 · 1.50s · intro`: the frame and its time counted from the scope's
   * first frame, and the named clips showing at video frame `frame`.
   */
  label(frame: number, scope: Scope): string {
    const local = frame - scope.first;
    const showing: string[] = [];
    for (const [id, window] of this.windows) {
      const name = this.byId.get(id)!.name;
      if (name !== undefined && shows(window, frame)) showing.push(name);
    }
    return [frameLabel(local, this.info.fps), ...showing].join(" · ");
  }
}

/** `f45 · 1.50s` */
export function frameLabel(frame: number, fps: number): string {
  return `f${frame} · ${(frame / fps).toFixed(2)}s`;
}

function shows(window: Window, frame: number): boolean {
  return frame >= window.first && frame < window.end;
}

function unique(frames: number[]): number[] {
  return [...new Set(frames)].sort((a, b) => a - b);
}
