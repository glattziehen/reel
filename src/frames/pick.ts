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

/** `count` frames spread evenly over `[from, to]`, both ends included. */
export function spread(from: number, to: number, count: number): number[] {
  if (count === 1) return [from];
  return unique(
    Array.from({ length: count }, (_, i) => from + Math.round((i * (to - from)) / (count - 1))),
  );
}

/**
 * The overview: every named clip in the scope early, at its middle and late,
 * and the scope itself the same way. A clip whose frame shows a named clip
 * inside it leaves that frame to the inner clip, so a parent's middle never
 * lands on a child's cut and frames are not repeated.
 */
export function overview(info: Info, scope: Scope): number[] {
  const windows = visibleWindows(info);
  const within = (clip: ClipInfo, outer: ClipInfo | undefined) =>
    outer === undefined || ancestors(info, clip).includes(outer.id);
  const named = info.clips.filter(
    (clip) => clip.name !== undefined && clip !== scope.clip && within(clip, scope.clip),
  );
  const entries = [
    { id: scope.clip?.id, window: scope },
    ...named.map((clip) => ({ id: clip.id, window: windows.get(clip.id)! })),
  ].filter(({ window }) => window.end > window.first);
  const frames: number[] = [];
  for (const { id, window } of entries) {
    const inner = entries.filter(
      (other) =>
        other.id !== id &&
        other.id !== undefined &&
        (id === undefined || ancestors(info, clipById(info, other.id)).includes(id)),
    );
    const length = window.end - window.first;
    const settle = Math.min(Math.round(SETTLE_SECONDS * info.fps), Math.floor(length / 4));
    // The late frame shows a staggered reveal complete, before an exit starts.
    for (const frame of [
      window.first + settle,
      window.first + Math.floor(length / 2),
      window.end - 1 - settle,
    ]) {
      if (inner.some((other) => shows(other.window, frame))) continue;
      frames.push(frame);
    }
  }
  return unique(frames);
}

/**
 * Every frame inside the scope where a clip starts or ends, a transition's
 * overlap included, with the frames around it that lie in the scope.
 */
export function cuts(info: Info, scope: Scope): Cut[] {
  const windows = [...visibleWindows(info).entries()].map(([id, window]) => ({
    clip: clipById(info, id),
    ...window,
  }));
  const boundaries = unique(
    windows
      .flatMap((window) => [window.first, window.end])
      .filter((frame) => frame > scope.first && frame < scope.end),
  );
  const strip = Math.max(1, Math.round(STRIP_SECONDS * info.fps));
  const names = (picked: typeof windows) => picked.flatMap(({ clip }) => clip.name ?? []);
  return boundaries.map((frame) => ({
    frame,
    ends: names(windows.filter((window) => window.end === frame)),
    starts: names(windows.filter((window) => window.first === frame)),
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
export function label(frame: number, info: Info, scope: Scope): string {
  const local = frame - scope.first;
  const showing = [...visibleWindows(info).entries()].flatMap(([id, window]) =>
    shows(window, frame) ? (clipById(info, id).name ?? []) : [],
  );
  return [`f${local}`, `${(local / info.fps).toFixed(2)}s`, ...showing].join(" · ");
}

/** Each clip's frames in the video, cut by its ancestors' windows and the video's. */
function visibleWindows(info: Info): Map<string, FrameSpan> {
  const windows = new Map<string, FrameSpan>();
  // Parents come before children.
  for (const clip of info.clips) {
    const outer =
      clip.parentId === null ? { first: 0, end: info.frames } : windows.get(clip.parentId)!;
    windows.set(clip.id, {
      first: Math.max(clip.start, outer.first),
      end: Math.min(clip.start + clip.frames, outer.end),
    });
  }
  return windows;
}

function shows(window: FrameSpan, frame: number): boolean {
  return frame >= window.first && frame < window.end;
}

function clipById(info: Info, id: string): ClipInfo {
  return info.clips.find((clip) => clip.id === id)!;
}

/** Ids of the clip's ancestors, innermost first. */
function ancestors(info: Info, clip: ClipInfo): string[] {
  const ids: string[] = [];
  for (let id = clip.parentId; id !== null; id = clipById(info, id).parentId) ids.push(id);
  return ids;
}

function unique(frames: number[]): number[] {
  return [...new Set(frames)].sort((a, b) => a - b);
}
