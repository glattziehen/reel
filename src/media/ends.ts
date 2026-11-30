// media_ends_early: footage whose picture runs out before its clip does,
// without data-hold. A sound shorter than its clip is the normal case and
// is not judged. See plan: Media: Footage timing.
import type { VideoInfo } from "../browser/session.ts";
import { finding, type Finding } from "../checks/findings.ts";
import { clipWindows, type Window } from "../runtime/frames.ts";
import type { FrameSources } from "../runtime/media.ts";
import { mediaOrigin } from "./clips.ts";

/** As in `src/runtime/frames.ts`: frame times and container times differ by float error only. */
const TIME_EPSILON = 1e-6;

/**
 * Every `<video>` whose picture ends at or before the start of its clip's
 * last frame inside `scope`, without `data-hold`: from there it paints
 * nothing. Pictures end where their probed frames do (`sources`, from frame
 * extraction); a file that cannot be read is another finding's concern.
 */
export function mediaEndsEarly(info: VideoInfo, sources: FrameSources, scope: Window): Finding[] {
  const windows = clipWindows(info.clips, info.frames);
  const clips = new Map(info.clips.map((clip) => [clip.id, clip]));
  return info.media.flatMap((media): Finding[] => {
    const duration = sources[media.src]?.end;
    if (media.kind !== "video" || media.hold || duration === undefined) return [];
    const clip = media.clip === null ? undefined : clips.get(media.clip);
    const start = clip?.start ?? 0;
    const window = clip === undefined ? { first: 0, end: info.frames } : windows.get(clip.id)!;
    const first = Math.max(window.first, start, scope.first);
    const last = Math.min(window.end, scope.end) - 1;
    if (last < first) return [];
    const stop = Math.min(media.end ?? Infinity, duration);
    // The first frame whose source time reaches the stop, as `sourceTime` counts.
    const runsOut =
      start + Math.ceil(((stop - media.offset - TIME_EPSILON) * info.fps) / media.speed);
    if (runsOut > last) return [];
    const from = Math.max(first, runsOut);
    return [
      finding("media_ends_early", {
        ...mediaOrigin(media),
        ...named(clip?.id, clips),
        frames: [from, last],
        message: `<video src="${media.src}"> runs out at f${runsOut} (${stop.toFixed(2)} s into the file), ${last - from + 1} frames before its clip ends: no picture shows on them`,
        fix: `add data-hold to keep its last picture until the clip ends, add data-speed="fit" with #t=<start>,<end> to stretch it over the clip, or give the clip frames={${runsOut - start}}`,
      }),
    ];
  });
}

/** The innermost named clip around clip `id`, as findings name it. */
function named(
  id: string | undefined,
  clips: Map<string, VideoInfo["clips"][number]>,
): { clip?: string } {
  for (let clip = id === undefined ? undefined : clips.get(id); clip !== undefined;) {
    if (clip.name !== undefined) return { clip: clip.name };
    clip = clip.parentId === null ? undefined : clips.get(clip.parentId);
  }
  return {};
}
