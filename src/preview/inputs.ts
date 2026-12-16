// Which project files each stretch of the video depends on, so a background
// draft of it is stale exactly when one of them changes. A chunk runs from
// one top-level clip's first frame to the next one's, a long scene cut in
// equal pieces of at most `CHUNK_SECONDS`; it depends on every
// clip that shows in it (a neighbour only where a transition overlaps), on
// the files those clips show (`src/diff/edits.ts`: their modules, what those
// import, the media they name), on the media the page placed in them, and
// on what touches every clip (stylesheets, the manifest, the video's file
// and what it draws outside its clips).
import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { editsOf } from "../diff/edits.ts";
import { clipWindows } from "../runtime/frames.ts";
import type { ClipInfo } from "../runtime/index.ts";
import type { MediaInfo } from "../runtime/media.ts";

/** What the viewer's page knows of the video: enough to plan its chunks. */
export type Layout = {
  width: number;
  height: number;
  fps: number;
  frames: number;
  clips: ClipInfo[];
  media: Pick<MediaInfo, "src" | "clip">[];
};

/** Frames `[first, end)` and the project files they depend on, sorted. */
export type PlannedChunk = { first: number; end: number; clips: ClipInfo[]; inputs: string[] };

/**
 * The longest chunk. A draft plays only once its whole chunk is written, so
 * a short chunk is in soon after an edit; batches (`./drafts.ts`) keep a
 * short one from costing a browser's boot.
 */
export const CHUNK_SECONDS = 1;

/** Directories that hold no input: reel's output, packages, history. */
const SKIP = new Set(["node_modules", ".reel", ".git"]);

/** The chunks of the video in `videoFile` (project-relative) as `layout` places its clips. */
export async function planChunks(
  root: string,
  videoFile: string,
  layout: Layout,
): Promise<PlannedChunk[]> {
  const { clips, frames } = layout;
  const edits = await editsOf({ work: root }, await projectFiles(root), videoFile);
  const shown = edits.byClip("work", clips);
  // Media the page placed: a path built at run time no source names, so
  // it is the clip's, not every clip's as a file no source names would be.
  const placed = new Map<string, string[]>();
  const owned = new Set<string>();
  for (const { src, clip } of layout.media) {
    const file = src.split("/").includes("..")
      ? undefined
      : [`public/${src}`, src].find((one) => existsSync(join(root, one)));
    if (file === undefined || clip === null) continue;
    placed.set(clip, [...(placed.get(clip) ?? []), file]);
    owned.add(file);
  }
  // `byClip` lists what touches every clip in each clip too; it is added once, here.
  const global = new Set(edits.everywhere);
  const everywhere = [
    videoFile,
    ...edits.everywhere.filter((file) => !owned.has(file)),
    ...edits.outside(clips),
  ];

  const windows = clipWindows(clips, frames);
  const starts = clips
    .filter((clip) => clip.parentId === null)
    .map((clip) => windows.get(clip.id)!)
    .filter((window) => window.end > window.first)
    .map((window) => window.first);
  const scenes = [...new Set([0, ...starts])]
    .filter((frame) => frame < frames)
    .sort((a, b) => a - b);
  // A long scene in equal pieces of at most CHUNK_SECONDS.
  const most = Math.max(1, Math.round(CHUNK_SECONDS * layout.fps));
  const bounds = scenes.flatMap((first, i) => {
    const length = (scenes[i + 1] ?? frames) - first;
    const size = Math.ceil(length / Math.ceil(length / most));
    return Array.from({ length: Math.ceil(length / size) }, (_, k) => first + k * size);
  });
  return bounds.map((first, i) => {
    const end = bounds[i + 1] ?? frames;
    const inside = clips.filter((clip) => {
      const window = windows.get(clip.id)!;
      return window.first < end && window.end > first;
    });
    const inputs = new Set(everywhere);
    for (const clip of inside) {
      for (const file of shown.get(clip.id) ?? []) if (!global.has(file)) inputs.add(file);
      for (const file of placed.get(clip.id) ?? []) inputs.add(file);
    }
    return { first, end, clips: inside, inputs: [...inputs].sort() };
  });
}

/** Every file of the project a video may depend on, project-relative with `/` separators. */
async function projectFiles(root: string, dir = ""): Promise<string[]> {
  const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => []);
  const files: string[] = [];
  for (const entry of entries) {
    if (SKIP.has(entry.name)) continue;
    const path = dir === "" ? entry.name : `${dir}/${entry.name}`;
    if (entry.isDirectory()) files.push(...(await projectFiles(root, path)));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}
