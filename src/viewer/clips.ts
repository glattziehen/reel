// Questions the viewer asks of the video's clips. No DOM, so tests can call
// them directly.
import { clipWindows } from "../runtime/frames.ts";
import type { ClipInfo } from "../runtime/index.ts";

/** A named clip as the timeline draws it: its visible frames and its depth among named clips. */
export type NamedClip = { clip: ClipInfo; first: number; end: number; depth: number };

/** Every named clip that shows at all, with how many named clips enclose it. */
export function namedClips(clips: readonly ClipInfo[], frames: number): NamedClip[] {
  const windows = clipWindows(clips, frames);
  const byId = new Map(clips.map((clip) => [clip.id, clip]));
  const depths = new Map<string, number>();
  const named: NamedClip[] = [];
  // Parents come before children.
  for (const clip of clips) {
    const parent = clip.parentId === null ? undefined : byId.get(clip.parentId);
    const outer = parent === undefined ? -1 : depths.get(parent.id)!;
    const depth = clip.name === undefined ? outer : outer + 1;
    depths.set(clip.id, depth);
    const { first, end } = windows.get(clip.id)!;
    if (clip.name !== undefined && end > first) named.push({ clip, first, end, depth });
  }
  return named;
}

/** The deepest named clip showing on `frame`, the later of two at one depth: what a reference names. */
export function clipAt(
  clips: readonly ClipInfo[],
  frames: number,
  frame: number,
): string | undefined {
  let found: NamedClip | undefined;
  for (const named of namedClips(clips, frames)) {
    if (frame < named.first || frame >= named.end) continue;
    if (found === undefined || named.depth >= found.depth) found = named;
  }
  return found?.clip.name;
}
