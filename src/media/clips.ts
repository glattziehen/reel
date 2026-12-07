// Where each <video> and <audio> lands in the captured frames, from the
// page's clips and media. Shared by frame extraction and the audio mix, so
// pictures and sound agree on every boundary.
import type { VideoInfo } from "../browser/session.ts";
import type { Finding } from "../checks/findings.ts";
import { clipWindows, type Samples, type Trim, type Window } from "../runtime/frames.ts";
import type { MediaInfo } from "../runtime/index.ts";
import type { FrameSources } from "../runtime/media.ts";

/** A `<video>` placed on some of the captured frames. */
export type VideoClip = {
  src: string;
  /** Where a finding about its file points. */
  at: Pick<Finding, "file" | "line">;
  /** The video frame that shows the source at `trim.offset`: its clip's first frame. */
  start: number;
  trim: Trim;
  /** The captured frames on which it may show: its clip's window, cut by the captures' samples. */
  frames: Samples;
};

/** A sound placed in the rendered output. */
export type AudioTrack = {
  /** Index of its element in the page's media: one element, however the scope cuts it. */
  media: number;
  src: string;
  kind: "video" | "audio";
  /** Where a finding about it points. */
  at: Pick<Finding, "file" | "line">;
  /** Second of the output it starts at. */
  start: number;
  /** Second of the source it starts from. */
  from: number;
  /** Seconds of the output it plays at most; the source may end sooner. */
  duration: number;
  /** Source seconds per second of output, its pitch kept. */
  speed: number;
  /** Gain by second from `start`: linear between points, held before the first and after the last. */
  volume: { at: number; gain: number }[];
  /** `data-loudness`: LUFS its sound is levelled to, as placed over the whole video, before `volume`. */
  loudness?: number;
  /**
   * `<audio loop>`: the stretch of source from `start` to `end` (the file's
   * end when absent) repeats; `from` counts on past `end`, unwrapped.
   */
  loop?: { start: number; end?: number };
};

/** The gain of `track` at `t` seconds from its start. */
export function gainAt(track: AudioTrack, t: number): number {
  const points = track.volume;
  const next = points.findIndex((point) => point.at > t);
  if (next === 0) return points[0]!.gain;
  if (next === -1) return points.at(-1)!.gain;
  const a = points[next - 1]!;
  const b = points[next]!;
  // The share first: a tiny gain times a time before dividing can round below 0.
  return a.gain + (b.gain - a.gain) * ((t - a.at) / (b.at - a.at));
}

/**
 * Second of the source `track` plays at `t` seconds from its start; a loop
 * wraps back to its start at its end, or at `fileEnd` (the source's length)
 * when it has none. `undefined` while a loop's length is unknown.
 */
export function sourceAt(track: AudioTrack, t: number, fileEnd: number): number | undefined {
  const s = track.from + t * track.speed;
  if (track.loop === undefined) return s;
  const { start } = track.loop;
  const end = Math.min(track.loop.end ?? Infinity, Number.isFinite(fileEnd) ? fileEnd : Infinity);
  if (!Number.isFinite(end) || end <= start) return undefined;
  const length = end - start;
  // `from` is never before the loop's start, and `t` never negative. A
  // remainder a rounding error short of the length is a wrap: 0, as the mix's samples.
  const phase = (s - start) % length;
  return start + (length - phase < 1e-6 ? 0 : phase);
}

/** The JSX line of a medium or clip, as a finding's `file` and `line`. */
export function jsxOrigin(element: { source?: string }): Pick<Finding, "file" | "line"> {
  const match = element.source === undefined ? null : /^(.*):(\d+)$/.exec(element.source);
  return match === null ? {} : { file: match[1]!, line: Number(match[2]) };
}

/** The innermost named clip around clip `id`, as findings name it. */
export function named(
  id: string | undefined,
  clips: Map<string, VideoInfo["clips"][number]>,
): { clip?: string } {
  for (let clip = id === undefined ? undefined : clips.get(id); clip !== undefined;) {
    if (clip.name !== undefined) return { clip: clip.name };
    clip = clip.parentId === null ? undefined : clips.get(clip.parentId);
  }
  return {};
}

/** Each medium's clip's first frame and window; the whole video outside every clip. */
function placements(info: VideoInfo): (media: MediaInfo) => { start: number; window: Window } {
  const windows = clipWindows(info.clips, info.frames);
  const starts = new Map(info.clips.map((clip) => [clip.id, clip.start]));
  return (media) =>
    media.clip === null
      ? { start: 0, window: { first: 0, end: info.frames } }
      : { start: starts.get(media.clip)!, window: windows.get(media.clip)! };
}

/** Every `<video>`'s frames inside each of `spans`, the frames a command captures. */
export function videoClips(info: VideoInfo, spans: Samples[]): VideoClip[] {
  const place = placements(info);
  return info.media.flatMap((media) => {
    if (media.kind !== "video") return [];
    const { start, window } = place(media);
    return spans.flatMap((span) => {
      const frames: Samples = {
        ...span,
        first: Math.max(window.first, span.first),
        end: Math.min(window.end, span.end),
      };
      return frames.end <= frames.first
        ? []
        : [{ src: media.src, at: jsxOrigin(media), start, trim: media, frames }];
    });
  });
}

/**
 * Every sound that plays in `span`, in seconds of the output, which starts
 * at the span's first frame. A sound starts on its clip's first frame from
 * its `#t=` offset into the file at its speed, is cut where the clip stops
 * showing or the span ends, and stops at the fragment's end, unless it
 * loops; a held video's sound also where `pictures`, its probed frames, end.
 */
export function audioTracks(
  info: VideoInfo,
  span: Window,
  pictures: FrameSources = {},
): AudioTrack[] {
  const place = placements(info);
  const { fps } = info;
  return info.media.flatMap((media, index): AudioTrack[] => {
    if (!media.audio) return [];
    const { start, window } = place(media);
    const first = Math.max(window.first, span.first, start);
    const end = Math.min(window.end, span.end);
    if (end <= first) return [];
    const from = media.offset + ((first - start) * media.speed) / fps;
    // A hold is silent: the sound stops where the picture does, at the
    // fragment's end or, for a video whose sound outlasts its frames, its last frame.
    // A picture that could not be read (`null`) shows nothing, so nothing is heard.
    const held = media.kind === "video" && media.hold;
    if (held && pictures[media.src] === null) return [];
    const picture = held ? pictures[media.src]?.end : undefined;
    // A loop plays until its clip stops showing.
    const stop = media.loop ? Infinity : Math.min(media.end ?? Infinity, picture ?? Infinity);
    const duration = Math.min((end - first) / fps, (stop - from) / media.speed);
    if (duration <= 0) return [];
    return [
      {
        media: index,
        src: media.src,
        kind: media.kind,
        at: jsxOrigin(media),
        start: (first - span.first) / fps,
        from,
        duration,
        speed: media.speed,
        // Points count from the clip's first frame; the track starts at `first`.
        volume: media.volume.map(({ frame, gain }) => ({
          at: (frame - (first - start)) / fps,
          gain,
        })),
        ...(media.loudness === undefined ? {} : { loudness: media.loudness }),
        ...(media.loop
          ? {
              loop: { start: media.offset, ...(media.end === undefined ? {} : { end: media.end }) },
            }
          : {}),
      },
    ];
  });
}
