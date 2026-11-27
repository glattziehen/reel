// Where each <video> and <audio> lands in the rendered module's frames and
// seconds, from the page's mounts and media. Shared by frame extraction and
// the audio mix, so pictures and sound agree on every boundary.
import type { MediaInfo, ModuleInfo } from "../runtime/index.ts";
import { firstFrameAtOrAfter } from "../runtime/frames.ts";

/** Frames `[first, end)` of the rendered module. */
export type Frames = { first: number; end: number };

/** A `<video>` placed on the rendered module's frames. */
export type VideoClip = {
  src: string;
  /** The module's `scene.html`, for findings. */
  file: string;
  /** Frame that shows the source at `offset`: the first module frame at or after `data-start`. */
  startFrame: number;
  offset: number;
  /** Frames on which the clip may show: its module visible, inside the rendered range. */
  frames: Frames;
};

/** A sound placed in the rendered output. */
export type AudioTrack = {
  src: string;
  file: string;
  kind: "video" | "audio";
  /** Second of the output it starts at. */
  at: number;
  /** Second of the source it starts from. */
  from: number;
  /** Seconds it plays at most; the source may end sooner. */
  duration: number;
  volume: number;
};

const prefix = (path: string): string => (path === "" ? "" : `${path}/`);

/**
 * Frames on which each mount is visible: its own window cut by every
 * ancestor's, and by `range` (seconds, half-open) when given.
 */
export function mountWindows(
  modules: ModuleInfo[],
  fps: number,
  range?: [number, number],
): Map<string, Frames> {
  const windows = new Map<string, Frames>();
  const outer: Frames =
    range === undefined
      ? { first: 0, end: Number.POSITIVE_INFINITY }
      : { first: firstFrameAtOrAfter(range[0], fps), end: firstFrameAtOrAfter(range[1], fps) };
  // Parents come before children, so a parent's window is always ready.
  for (const module of modules) {
    const parent = module.parentId === null ? outer : windows.get(module.parentId)!;
    windows.set(module.id, {
      first: Math.max(parent.first, Math.round(module.start * fps)),
      end: Math.min(parent.end, Math.round(module.end * fps)),
    });
  }
  return windows;
}

/** Every distinct `<video>` source, with the `scene.html` of the first module that uses it. */
export function videoSources(
  media: MediaInfo[],
  modules: ModuleInfo[],
): { src: string; file: string }[] {
  const byId = new Map(modules.map((module) => [module.id, module]));
  const sources = new Map<string, string>();
  for (const tag of media) {
    if (tag.kind === "video" && !sources.has(tag.src)) {
      sources.set(tag.src, `${prefix(byId.get(tag.mount)!.path)}scene.html`);
    }
  }
  return [...sources].map(([src, file]) => ({ src, file }));
}

/** Every `<video>` with at least one frame to show. */
export function videoClips(
  media: MediaInfo[],
  modules: ModuleInfo[],
  fps: number,
  range?: [number, number],
): VideoClip[] {
  const windows = mountWindows(modules, fps, range);
  const byId = new Map(modules.map((module) => [module.id, module]));
  return media.flatMap((tag) => {
    if (tag.kind !== "video") return [];
    const module = byId.get(tag.mount)!;
    const window = windows.get(tag.mount)!;
    const startFrame = Math.round(module.start * fps) + firstFrameAtOrAfter(tag.start, fps);
    const frames = { first: Math.max(window.first, startFrame), end: window.end };
    if (frames.end <= frames.first) return [];
    return [
      {
        src: tag.src,
        file: `${prefix(module.path)}scene.html`,
        startFrame,
        offset: tag.offset,
        frames,
      },
    ];
  });
}

/**
 * Every sound that plays inside the rendered range, in output seconds. An
 * `<audio>` starts at its module's start plus `data-start`; a video's sound
 * starts with its first frame, from `data-offset` into the source. Each is
 * cut where its module stops being visible.
 */
export function audioTracks(
  media: MediaInfo[],
  modules: ModuleInfo[],
  fps: number,
  range?: [number, number],
): AudioTrack[] {
  const windows = mountWindows(modules, fps, range);
  const byId = new Map(modules.map((module) => [module.id, module]));
  const origin = range === undefined ? 0 : firstFrameAtOrAfter(range[0], fps) / fps;
  return media.flatMap((tag): AudioTrack[] => {
    if (!tag.audio) return [];
    const module = byId.get(tag.mount)!;
    const window = windows.get(tag.mount)!;
    // A video's sound follows its frames, which start on a whole frame.
    const start =
      tag.kind === "video"
        ? (Math.round(module.start * fps) + firstFrameAtOrAfter(tag.start, fps)) / fps
        : module.start + tag.start;
    const from = Math.max(start, window.first / fps);
    const to = window.end / fps;
    if (to <= from) return [];
    return [
      {
        src: tag.src,
        file: `${prefix(module.path)}scene.html`,
        kind: tag.kind,
        at: from - origin,
        from: tag.offset + (from - start),
        duration: to - from,
        volume: tag.volume,
      },
    ];
  });
}
