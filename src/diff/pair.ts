// Which base frame each sampled working frame is compared with.
import { clipWindows } from "../runtime/frames.ts";
import type { ClipInfo } from "../runtime/index.ts";
import { indexed } from "./classify.ts";

/** What a booted page says about its timeline; enough to place frames. */
export type PageInfo = { fps: number; frames: number; clips: ClipInfo[] };

/**
 * The base frame to compare with each working frame, or `undefined` when the
 * base shows nothing that corresponds. A frame is paired through a clip on
 * screen in both trees, at the same frame local to that clip, so a clip that
 * only moved in time (an earlier one got longer) is compared with itself
 * rather than with whatever the base showed at the same frame of the video.
 * Clips are tried innermost first, unedited before edited ones, then their
 * ancestors, then the video itself. The first that shows at the mapped base
 * frame decides. A clip's counterpart is the base clip of the same name, or
 * of the same place in the tree when it has none.
 */
export function pairFrames(
  work: PageInfo,
  base: PageInfo | undefined,
  frames: number[],
  isEdited: (clip: ClipInfo) => boolean,
): (number | undefined)[] {
  if (base === undefined) return frames.map(() => undefined);
  const workWindows = clipWindows(work.clips, work.frames);
  const toBase = baseFrameOf(base);
  const clips = indexed(work.clips);
  return frames.map((frame) => {
    const shown = work.clips.filter((clip) => {
      const window = workWindows.get(clip.id)!;
      return window.first <= frame && frame < window.end;
    });
    const showing = new Set(shown.map((clip) => clip.parentId));
    const leaves = shown.filter((clip) => !showing.has(clip.id));
    const outer = shown
      .filter((clip) => showing.has(clip.id))
      .sort((a, b) => clips.get(b.id)!.depth - clips.get(a.id)!.depth);
    const order = [
      ...leaves.filter((clip) => !isEdited(clip)),
      ...leaves.filter((clip) => isEdited(clip)),
      ...outer,
    ];
    for (const clip of order) {
      const at = toBase(clip, frame);
      if (at !== undefined) return at;
    }
    return frame < base.frames ? frame : undefined;
  });
}

/**
 * Maps working frame `frame` of `clip` to the same frame local to its
 * counterpart in `base`; `undefined` when `base` has no counterpart or does
 * not show it there.
 */
export function baseFrameOf(base: PageInfo): (clip: ClipInfo, frame: number) => number | undefined {
  const windows = clipWindows(base.clips, base.frames);
  const counterparts = new Map(base.clips.map((clip) => [clipKey(clip), clip]));
  return (clip, frame) => {
    const counterpart = counterparts.get(clipKey(clip));
    if (counterpart === undefined) return undefined;
    const at = counterpart.start + (frame - clip.start);
    const window = windows.get(counterpart.id)!;
    return window.first <= at && at < window.end ? at : undefined;
  };
}

/** What matches a clip with its counterpart in the other tree: its name, or its place in the clip tree. */
function clipKey(clip: ClipInfo): string {
  return clip.name === undefined ? `#${clip.id}` : `=${clip.name}`;
}
