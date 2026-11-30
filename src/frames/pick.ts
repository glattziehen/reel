// Which frames a sheet shows and how each is labelled: pure arithmetic on
// the page's clips, in frames of the video. A scope is the video, or the
// clip `--scene` names, whose frames the CLI counts from its first.

import type { VideoInfo } from "../browser/session.ts";
import { frameSpan, type FrameSpan } from "../render/encode.ts";
import type { ClipInfo } from "../runtime/index.ts";

type Info = Pick<VideoInfo, "fps" | "frames" | "clips">;

/** The frames a command works on: `[first, end)` of the video, and the clip `--scene` names. */
export type Scope = FrameSpan & { clip?: ClipInfo };

/** A boundary where some clip starts or ends, and the frames around it. */
export type Cut = {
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

/** The video, or the clip named `scene`; throws when no clip has that name or it never shows. */
export function scopeOf(info: Info, scene?: string): Scope {
  const span = frameSpan(info, undefined, scene);
  const clip = scene === undefined ? undefined : info.clips.find((one) => one.name === scene);
  return clip === undefined ? span : { ...span, clip };
}

/**
 * The video's frame for each of `frames`, counted from the scope's first;
 * throws, naming `flag`, when one lies past the scope's last frame.
 */
export function videoFrames(scope: Scope, frames: number[], flag: string): number[] {
  const last = scope.end - scope.first - 1;
  const beyond = frames.filter((frame) => frame > last);
  if (beyond.length > 0) {
    const of = scope.clip === undefined ? "" : ` of "${scope.clip.name}"`;
    throw new Error(`${flag} ${beyond.join(",")} lies past the last frame${of}, ${last}`);
  }
  return frames.map((frame) => scope.first + frame);
}

/** `count` frames spread evenly over `[from, to]`, both ends included; at most every frame of it. */
export function spread(from: number, to: number, count: number): number[] {
  const n = Math.min(count, to - from + 1);
  if (n === 1) return [from];
  return unique(
    Array.from({ length: n }, (_, i) => from + Math.round((i * (to - from)) / (n - 1))),
  );
}

/**
 * The video's clips indexed once, for a command that picks and labels many
 * frames: a video of a thousand clips is planned in milliseconds.
 */
export class Timeline {
  readonly info: Info;
  /** Each clip that shows on some frame, with its frames cut by its ancestors' and the video's. */
  private readonly windows = new Map<string, FrameSpan>();
  private readonly byId = new Map<string, ClipInfo>();
  private readonly children = new Map<string, ClipInfo[]>();

  constructor(info: Info) {
    this.info = info;
    const all = new Map<string, FrameSpan>();
    // Parents come before children.
    for (const clip of info.clips) {
      this.byId.set(clip.id, clip);
      if (clip.parentId !== null) {
        const siblings = this.children.get(clip.parentId) ?? [];
        siblings.push(clip);
        this.children.set(clip.parentId, siblings);
      }
      const outer =
        clip.parentId === null ? { first: 0, end: info.frames } : all.get(clip.parentId)!;
      const window = {
        first: Math.max(clip.start, outer.first),
        end: Math.min(clip.start + clip.frames, outer.end),
      };
      all.set(clip.id, window);
      if (window.end > window.first) this.windows.set(clip.id, window);
    }
  }

  /**
   * The overview: every named clip in the scope early, at its middle and
   * late, and the scope itself the same way. A frame that shows a named clip
   * inside the one it was taken for is left to that inner clip, so a
   * parent's middle never lands on a child's cut and frames are not repeated.
   */
  overview(scope: Scope): number[] {
    const entries: { window: FrameSpan; inner: FrameSpan[] }[] = [];
    // Returns the windows of the named clips at or under `clip`, and records an entry for each named one.
    const walk = (clip: ClipInfo): FrameSpan[] => {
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
    return [`f${local}`, `${(local / this.info.fps).toFixed(2)}s`, ...showing].join(" · ");
  }
}

function shows(window: FrameSpan, frame: number): boolean {
  return frame >= window.first && frame < window.end;
}

function unique(frames: number[]): number[] {
  return [...new Set(frames)].sort((a, b) => a - b);
}
