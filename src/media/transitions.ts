// transition_same_footage: a clip that enters with a transition while the
// clip before it shows the same footage file. Two moments of one recording
// then show at once, a double image while the picture moves. See plan:
// Media: Footage timing.
import type { VideoInfo } from "../browser/session.ts";
import { finding, type Finding } from "../checks/findings.ts";
import { clipWindows, sourceFrameAt, sourceTime, type Window } from "../runtime/frames.ts";
import type { ClipInfo } from "../runtime/index.ts";
import type { FrameSources, MediaInfo } from "../runtime/media.ts";
import { jsxOrigin, named } from "./clips.ts";

/**
 * Every `enter` inside `scope` during which a `<video>` in the entering clip
 * and one in the clip before it show a picture of the same file on the same
 * frames. A cut has no overlap, so it is never judged; a video that shows no
 * picture on a frame (not started, run out, before its stream) does not count.
 */
export function sameFootageTransitions(
  info: VideoInfo,
  sources: FrameSources,
  scope: Window,
): Finding[] {
  const windows = clipWindows(info.clips, info.frames);
  const clips = new Map(info.clips.map((clip) => [clip.id, clip]));
  /** Whether `media` paints a picture on `frame`, by the rule the page's videos follow. */
  const shows = (media: MediaInfo, frame: number): boolean => {
    const source = sources[media.src]!;
    const clip = clips.get(media.clip!)!;
    const s = sourceTime(frame, clip.start, windows.get(clip.id)!, media, info.fps);
    return s !== undefined && sourceFrameAt(source.pts, source.end, s, media.hold) >= 0;
  };
  // A file that cannot be read shows nothing; footage outside every clip is under both sides alike.
  const videos = info.media.filter(
    (media) => media.kind === "video" && media.clip !== null && sources[media.src] != null,
  );
  return info.clips.flatMap((entering): Finding[] => {
    if (entering.overlap === 0) return [];
    const before = clips.get(previousSibling(entering.id))!;
    const first = Math.max(entering.start, scope.first);
    const end = Math.min(entering.start + entering.overlap, scope.end);
    const outgoing = videos.filter((media) => inside(media, before));
    const incoming = videos.filter((media) => inside(media, entering));
    // Per file, the first and last frame on which both sides show it.
    const spans = new Map<string, [number, number]>();
    for (let frame = first; frame < end; frame++) {
      for (const media of incoming) {
        if (!shows(media, frame)) continue;
        if (!outgoing.some((other) => other.src === media.src && shows(other, frame))) continue;
        spans.set(media.src, [spans.get(media.src)?.[0] ?? frame, frame]);
      }
    }
    const tag = entering.name === undefined ? "<Clip>" : `<Clip name="${entering.name}">`;
    return [...spans].map(([src, frames]) =>
      finding("transition_same_footage", {
        ...jsxOrigin(entering),
        ...named(entering.id, clips),
        frames,
        message: `${tag} enters with a ${entering.overlap}-frame transition while the clip before it shows the same footage, ${src}: two moments of one recording show at once`,
        fix: `cut instead: remove enter from this <Clip>, which then starts where the clip before it ends, ${entering.overlap} frames later; shorten a clip by ${entering.overlap} frames to keep the video's length`,
      }),
    );
  });
}

/** The clip before `id` among its parent's: in a sequence, the one it enters over. */
function previousSibling(id: string): string {
  const dot = id.lastIndexOf(".");
  return `${id.slice(0, dot + 1)}${Number(id.slice(dot + 1)) - 1}`;
}

/** Whether `media` is inside `clip`, at any depth. */
function inside(media: MediaInfo, clip: ClipInfo): boolean {
  return media.clip === clip.id || media.clip!.startsWith(`${clip.id}.`);
}
