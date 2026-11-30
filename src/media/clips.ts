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
  /** The video frame that shows the source at `trim.offset`: its clip's first frame. */
  start: number;
  trim: Trim;
  /** The captured frames on which it may show: its clip's window, cut by the captures' samples. */
  frames: Samples;
};

/** A sound placed in the rendered output. */
export type AudioTrack = {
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
  volume: number;
};

/** The JSX line of a medium, as a finding's `file` and `line`. */
export function mediaOrigin(media: MediaInfo): Pick<Finding, "file" | "line"> {
  const match = media.source === undefined ? null : /^(.*):(\d+)$/.exec(media.source);
  return match === null ? {} : { file: match[1]!, line: Number(match[2]) };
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
      return frames.end <= frames.first ? [] : [{ src: media.src, start, trim: media, frames }];
    });
  });
}

/**
 * Every sound that plays in `span`, in seconds of the output, which starts
 * at the span's first frame. A sound starts on its clip's first frame from
 * its `#t=` offset into the file at its speed, is cut where the clip stops
 * showing or the span ends, and stops at the fragment's end; a held video's
 * sound also where `pictures`, its probed frames, end.
 */
export function audioTracks(
  info: VideoInfo,
  span: Window,
  pictures: FrameSources = {},
): AudioTrack[] {
  const place = placements(info);
  const { fps } = info;
  return info.media.flatMap((media): AudioTrack[] => {
    if (!media.audio) return [];
    const { start, window } = place(media);
    const first = Math.max(window.first, span.first, start);
    const end = Math.min(window.end, span.end);
    if (end <= first) return [];
    const from = media.offset + ((first - start) * media.speed) / fps;
    // A hold is silent: the sound stops where the picture does, at the
    // fragment's end or, for a video whose sound outlasts its frames, its last frame.
    const picture = media.kind === "video" && media.hold ? pictures[media.src]?.end : undefined;
    const stop = Math.min(media.end ?? Infinity, picture ?? Infinity);
    const duration = Math.min((end - first) / fps, (stop - from) / media.speed);
    if (duration <= 0) return [];
    return [
      {
        src: media.src,
        kind: media.kind,
        at: mediaOrigin(media),
        start: (first - span.first) / fps,
        from,
        duration,
        speed: media.speed,
        volume: media.volume,
      },
    ];
  });
}
