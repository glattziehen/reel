import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { withPool } from "../browser/pool.ts";
import type { ImageFormat, VideoInfo } from "../browser/session.ts";
import { FindingsError, type Finding } from "../checks/findings.ts";
import { shift } from "../render/encode.ts";
import { rangeLength } from "../runtime/frames.ts";
import type { Rect } from "../runtime/probe.ts";
import { makeTempDir, removeTempDir } from "../temp.ts";
import { cropFile, cropRegion, type Crop } from "./crop.ts";
import {
  frameLabel,
  scopeOf,
  scopeRange,
  spread,
  Timeline,
  videoFrames,
  type Scope,
} from "./pick.ts";
import { captureScale, paginate, sheetHtml, sheetWidth, type Row, type Sheet } from "./sheets.ts";

export type FramesOptions = {
  /** Frames to show, counted from the scope's first; negative ones from its end (-1 the last). */
  at?: number[];
  /** `count` frames spread over `[from, to]`, counted as `at`. */
  range?: { from: number; to: number; count: number };
  /** Add a strip across every cut. */
  cuts: boolean;
  /** Write only this region of each `at` frame, in video pixels, enlarged; no sheets. */
  crop?: Rect;
  /** Name of the clip to look at alone, with frame numbers local to it. */
  scene?: string;
  /** Output directory. */
  output: string;
  /** The name of the project's video to look at. */
  video: string;
  workers: number;
};

export type FramesResult = {
  /** Absolute paths of the images written. */
  sheets: string[];
  /** Every frame shown, counted from the scope's first. */
  frames: number[];
  /** With `crop`: the region shown, clamped to the canvas, and the scale it was captured at. */
  crop?: Crop;
  findings: Finding[];
};

/** Browsers worth starting before planning: every overview has at least three frames (early, middle, late of the video). */
const OVERVIEW_WORKERS = 3;

/**
 * A sheet's tiles are only looked at, so they may be lossy where that is
 * faster (see plan: Rendering: Capture JPEG through CDP).
 */
const TILE_FORMAT: ImageFormat = "jpeg";
/** Sheets of earlier runs, which this run replaces: one look at a time. */
const SHEET_FILE = /^(sheet|cuts)-\d+\.png$/;

/**
 * Captures the chosen frames and writes them: one frame at full size as
 * `frame-<n>.png`, several as labelled contact sheets `sheet-<i>.png`, and
 * cut strips as `cuts-<i>.png`. With neither `at` nor `range` the sheets are
 * the overview. With `crop`, each frame is its region alone, `crop-<n>-….png`. Files are written into a staging directory and moved into
 * place only when all of them were written, so a failed run leaves nothing
 * behind.
 */
export async function captureFrames(root: string, options: FramesOptions): Promise<FramesResult> {
  const output = resolve(options.output);
  const { range } = options;
  const chosen = options.at !== undefined || range !== undefined;
  // Known before the browsers start, these bound how many are worth starting;
  // a range counted from both ends has at least one frame, and the pool grows to the rest.
  const asked =
    new Set(options.at ?? []).size +
    (range === undefined ? 0 : Math.min(range.count, rangeLength([range.from, range.to]) ?? 1));
  // Otherwise the work is known only from the booted video: a few browsers
  // boot, plan, and start capturing while the pool grows to the work.
  const workers =
    chosen && !options.cuts
      ? Math.min(options.workers, asked)
      : Math.min(options.workers, OVERVIEW_WORKERS);
  await mkdir(output, { recursive: true });
  const staging = await makeTempDir(".staging-", output);
  let offset = 0;
  try {
    // Planned once from the booted video, before capture: footage is
    // extracted for the planned frames only.
    let planned: ReturnType<typeof plan> | undefined;
    const plan = (info: VideoInfo) => {
      const scope = scopeOf(info, options.scene);
      const timeline = new Timeline(info);
      // The range is resolved and checked before its frames are listed: --count may be huge.
      let spreadFrames: number[] = [];
      if (range !== undefined) {
        const [from, to] = scopeRange(scope, [range.from, range.to]);
        spreadFrames = spread(scope.first + from, scope.first + to, range.count);
      }
      const grid = chosen
        ? [...videoFrames(scope, options.at ?? [], "--at"), ...spreadFrames]
        : timeline.overview(scope);
      const gridFrames = [...new Set(grid)].sort((a, b) => a - b);
      const strips = options.cuts ? timeline.cuts(scope) : [];
      const crop = options.crop === undefined ? undefined : cropRegion(options.crop, info);
      const still = crop === undefined && gridFrames.length === 1 ? gridFrames[0] : undefined;

      // Each frame is captured once, at the largest size a sheet shows it;
      // a sheet's browser scales it down to the tile.
      const scales = new Map<number, number>();
      const need = (frame: number, scale: number) =>
        scales.set(frame, Math.max(scales.get(frame) ?? 0, scale));
      const gridScale =
        crop?.scale ?? (still !== undefined ? 1 : captureScale("frames", info.width, info.height));
      for (const frame of gridFrames) need(frame, gridScale);
      const cutScale = captureScale("cuts", info.width, info.height);
      for (const strip of strips) for (const frame of strip.frames) need(frame, cutScale);
      return { scope, timeline, gridFrames, strips, still, crop, captures: [...scales.entries()] };
    };
    const planOf = (info: VideoInfo) => (planned ??= plan(info));
    const captures = (info: VideoInfo) =>
      planOf(info).captures.map(([frame]) => ({ first: frame, end: frame + 1 }));
    const pooled = { workers, scale: 1, video: options.video, captures };
    const written = await withPool(root, pooled, async (pool) => {
      const { info } = pool;
      const { scope, timeline, gridFrames, strips, still, crop, captures } = planOf(info);
      offset = scope.first;
      pool.grow(Math.min(options.workers, captures.length));
      // A single frame or a crop is written as it was captured, a PNG: a
      // crop is for reading small text, which JPEG blurs at its edges. A cut
      // strip that shows the single frame reuses that capture.
      const captured = await pool.map(captures, (session, [frame, scale], signal) =>
        session.capture(frame, signal, {
          scale,
          format: frame === still || crop !== undefined ? "png" : TILE_FORMAT,
          ...(crop === undefined ? {} : { clip: crop }),
        }),
      );
      const images = new Map(captures.map(([frame], i) => [frame, captured[i]!]));

      const tile = (frame: number, mark = false) => ({
        image: images.get(frame)!,
        label: timeline.label(frame, scope),
        ...(mark ? { mark } : {}),
      });
      const about = [
        ...(scope.clip === undefined ? [] : [`clip ${scope.clip.name}`]),
        `${info.width}×${info.height} at ${info.fps} fps`,
      ].join(" · ");
      const files: ({ name: string; image: Buffer } | { name: string; sheet: Sheet })[] = [];
      if (crop !== undefined) {
        for (const frame of gridFrames) {
          files.push({
            name: cropFile(frame - scope.first, crop, options.scene),
            image: images.get(frame)!,
          });
        }
      } else if (still !== undefined) {
        files.push({
          name: frameFile(still - scope.first, options.scene),
          image: images.get(still)!,
        });
      } else if (gridFrames.length > 1) {
        const title = chosen
          ? `frames ${gridFrames.map((frame) => frame - scope.first).join(", ")}`
          : "overview: each named clip early, middle and late";
        const rows: Row[] = [{ tiles: gridFrames.map((frame) => tile(frame)) }];
        for (const [index, sheet] of paginate(
          "frames",
          `${title} · ${about}`,
          info,
          rows,
        ).entries()) {
          files.push({ name: `sheet-${index + 1}.png`, sheet });
        }
      }
      const cutRows: Row[] = strips.map((cut) => ({
        heading: cutHeading(cut.frame, cut.ends, cut.starts, info.fps, scope),
        tiles: cut.frames.map((frame) => tile(frame, frame === cut.frame)),
      }));
      if (cutRows.length > 0) {
        for (const [index, sheet] of paginate("cuts", `cuts · ${about}`, info, cutRows).entries()) {
          files.push({ name: `cuts-${index + 1}.png`, sheet });
        }
      }
      await pool.map(files, async (session, file) => {
        const image =
          "image" in file
            ? file.image
            : await session.screenshotHtml(sheetHtml(file.sheet), sheetWidth(file.sheet));
        await writeFile(join(staging, file.name), image);
      });
      return {
        names: files.map((file) => file.name),
        frames: captures.map(([frame]) => frame - scope.first).sort((a, b) => a - b),
        crop,
        findings: shift(pool.findings(), offset),
      };
    });
    await publish(output, staging, written.names, SHEET_FILE);
    return {
      sheets: written.names.map((name) => join(output, name)),
      frames: written.frames,
      ...(written.crop === undefined ? {} : { crop: written.crop }),
      findings: written.findings,
    };
  } catch (error) {
    // With --scene, frame numbers are the clip's own.
    if (error instanceof FindingsError) throw new FindingsError(shift(error.findings, offset));
    throw error;
  } finally {
    await removeTempDir(staging);
  }
}

/**
 * Moves `names` from `staging` into `output`, replacing the files of the
 * run before, those `earlier` matches. A move that fails takes back the
 * ones before it and restores the earlier files, so a run publishes all or
 * nothing.
 */
export async function publish(
  output: string,
  staging: string,
  names: string[],
  earlier: RegExp,
): Promise<void> {
  // Only files: a directory of the user's that happens to match stays.
  const stale = (await readdir(output, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && earlier.test(entry.name))
    .map((entry) => entry.name);
  const kept = await makeTempDir(".previous-", staging);
  const moved: string[] = [];
  const published: string[] = [];
  try {
    for (const name of stale) {
      await rename(join(output, name), join(kept, name));
      moved.push(name);
    }
    for (const name of names) {
      await rename(join(staging, name), join(output, name));
      published.push(name);
    }
  } catch (error) {
    await Promise.all(published.map((name) => rm(join(output, name), { force: true })));
    for (const name of moved) await rename(join(kept, name), join(output, name));
    throw error;
  }
}

/** `frame-45.png`; with `--scene`, `frame-intro-45.png`, so local frames of two scenes never share a file. */
function frameFile(frame: number, scene: string | undefined): string {
  return scene === undefined
    ? `frame-${frame}.png`
    : `frame-${encodeURIComponent(scene)}-${frame}.png`;
}

/** `cut at f90 · 3.00s · ends intro · starts chart` */
function cutHeading(frame: number, ends: string[], starts: string[], fps: number, scope: Scope) {
  const local = frame - scope.first;
  return [
    `cut at ${frameLabel(local, fps)}`,
    ...(ends.length > 0 ? [`ends ${ends.join(", ")}`] : []),
    ...(starts.length > 0 ? [`starts ${starts.join(", ")}`] : []),
  ].join(" · ");
}
