import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { withPool, type Pool } from "../browser/pool.ts";
import type { Finding } from "../checks/findings.ts";
import { makeTempDir, removeTempDir } from "../temp.ts";
import type { ModuleRef } from "../project/config.ts";
import { framesOf } from "../runtime/frames.ts";
import { label, planReview, type ReviewFrame } from "./review.ts";
import {
  captureScale,
  paginate,
  sheetHtml,
  sheetWidth,
  type Row,
  type SheetKind,
  type Tile,
} from "./sheets.ts";

export type SnapshotOptions = {
  /** Module-local seconds to capture as stills. */
  at: number[];
  /** `count` stills spread evenly over module-local seconds `[from, to)`. */
  range?: { from: number; to: number; count: number };
  review: boolean;
  /** Render the module where it sits in the project, not alone. */
  inParent: boolean;
  /** Output directory; default `.reel/snapshots/<module path>` in the project. */
  output?: string;
  workers: number;
};

export type SnapshotResult = {
  /** `t` in module-local seconds, on the frame grid; `path` absolute. */
  stills: { t: number; path: string }[];
  /** Absolute paths of the sheets, modules first, then cuts, then phone. */
  sheets: string[];
  findings: Finding[];
};

/** Where the module's frames fall on the page that renders it. */
type Placement = { pool: Pool; scope: string; offset: number; frames: number };

/** One capture: a page frame at a scale, written as a still when `still` names it. */
type Capture = { frame: number; scale: number; still?: string };

/** Default output directory, inside the project's reel-owned `.reel/`. */
export function snapshotDir(ref: ModuleRef): string {
  return join(ref.projectRoot, ".reel", "snapshots", ref.module);
}

/**
 * The module's part of every file name: its path percent-encoded, or `.` for
 * the root, which no encoded path can be. With the frame index it keeps two
 * modules, or two frames, from ever sharing a file in one directory.
 */
function fileTag(module: string): string {
  return module === "" ? "." : encodeURIComponent(module);
}

/**
 * Captures stills and sheets on the pool. Files are written into a staging
 * directory as captures finish and moved into the output directory only when
 * all of them were written, so a failed run leaves nothing behind.
 */
export async function snapshot(ref: ModuleRef, options: SnapshotOptions): Promise<SnapshotResult> {
  if (options.inParent && ref.module === "") {
    throw new Error("the root module has no parent; drop --in-parent");
  }
  const output = resolve(options.output ?? snapshotDir(ref));
  const stillCount = options.at.length + (options.range?.count ?? 0);
  // Sheet captures far outnumber the workers; a few stills need no more workers than stills.
  const workers = options.review ? options.workers : Math.min(options.workers, stillCount);
  const page = options.inParent ? { ...ref, module: "" } : ref;
  const tag = fileTag(ref.module);
  const suffix = options.inParent ? "-in-parent" : "";
  await mkdir(output, { recursive: true });
  const staging = await makeTempDir(".staging-", output);
  try {
    const result = await withPool(page, { workers, scale: 1 }, async (pool) => {
      const placement = place(pool, ref, options.inParent);
      const local = (frame: number) => (frame - placement.offset) / pool.fps;
      const stillFrames = [
        ...new Set([...options.at, ...rangeTimes(options.range)].map((t) => frameAt(placement, t))),
      ];
      const stills = stillFrames.map((frame) => ({
        frame,
        name: `still-${tag}-f${frame - placement.offset}${suffix}.png`,
      }));
      const plan = options.review
        ? planReview(pool.modules, pool.fps, placement.frames, placement.scope)
        : { modules: [], cuts: [] };
      const { width, height } = ref.config;
      const captures: Capture[] = [
        ...stills.map(({ frame, name }) => ({ frame, scale: 1, still: name })),
        ...plan.modules.map(({ frame }) => ({
          frame,
          scale: captureScale("modules", width, height),
        })),
        ...plan.cuts.flatMap((cut) =>
          cut.frames.map(({ frame }) => ({ frame, scale: captureScale("cuts", width, height) })),
        ),
      ];
      // Stills go to disk as soon as they are captured; only the small sheet tiles stay in memory.
      const images = await pool.map(captures, async (session, capture, signal) => {
        const image = await session.capture(capture.frame / pool.fps, signal, capture.scale);
        if (capture.still === undefined) return image;
        await writeFile(join(staging, capture.still), image);
        return undefined;
      });

      let next = stills.length;
      const tile = (frame: ReviewFrame, mark = false): Tile => ({
        image: images[next++]!,
        label: `t=${seconds(local(frame.frame))}s · ${frame.modules.join(" + ")}`,
        ...(mark ? { mark } : {}),
      });
      const moduleTiles = [{ tiles: plan.modules.map((frame) => tile(frame)) }];
      const cutRows: Row[] = plan.cuts.map((cut) => ({
        heading: [
          `cut at t=${seconds(local(cut.frame))}s`,
          ...(cut.ends.length > 0 ? [`ends ${cut.ends.join(", ")}`] : []),
          ...(cut.starts.length > 0 ? [`starts ${cut.starts.join(", ")}`] : []),
        ].join(" · "),
        tiles: cut.frames.map((frame) => tile(frame, frame.frame === cut.frame)),
      }));
      const about = `${label(ref.module)}${options.inParent ? " in its parent" : ""} · ${width}×${height} at ${pool.fps} fps`;
      const size = { width, height };
      const sheets = options.review
        ? [
            ...paginate("modules", `module sheet · ${about}`, size, moduleTiles),
            ...paginate("cuts", `cut strip · ${about}`, size, cutRows),
            ...paginate("phone", `phone sheet, 360 px wide · ${about}`, size, moduleTiles),
          ]
        : [];
      const counts = new Map<SheetKind, number>();
      const sheetNames = sheets.map((sheet) => {
        const number = (counts.get(sheet.kind) ?? 0) + 1;
        counts.set(sheet.kind, number);
        // Zero-padded so the files list in order.
        const digits = String(sheets.filter((other) => other.kind === sheet.kind).length).length;
        return `review-${tag}-${sheet.kind}-${String(number).padStart(digits, "0")}${suffix}.png`;
      });
      await pool.map(
        sheets.map((sheet, index) => ({ sheet, name: sheetNames[index]! })),
        async (session, { sheet, name }) => {
          const image = await session.screenshotHtml(sheetHtml(sheet), sheetWidth(sheet));
          await writeFile(join(staging, name), image);
        },
      );
      return {
        stills: stills.map(({ frame, name }) => ({ t: local(frame), path: join(output, name) })),
        sheets: sheetNames.map((name) => join(output, name)),
        findings: pool.findings(),
      };
    });
    if (options.review) await removeOldSheets(output, tag, suffix);
    // A move that fails takes back the ones before it, so a run publishes all or nothing.
    const published: string[] = [];
    try {
      for (const path of [...result.stills.map((still) => still.path), ...result.sheets]) {
        await rename(join(staging, basename(path)), path);
        published.push(path);
      }
    } catch (error) {
      await Promise.all(published.map((path) => rm(path, { force: true })));
      throw error;
    }
    return result;
  } finally {
    await removeTempDir(staging);
  }
}

function place(pool: Pool, ref: ModuleRef, inParent: boolean): Placement {
  const frames = framesOf(pool.duration, pool.fps);
  if (!inParent) return { pool, scope: pool.modules[0]!.id, offset: 0, frames };
  const mount = pool.modules.find((candidate) => candidate.path === ref.module);
  if (mount === undefined) {
    throw new Error(`no module in the project mounts ${ref.module}; add a <reel-scene> for it`);
  }
  return { pool, scope: mount.id, offset: Math.round(mount.start * pool.fps), frames };
}

/** The page frame nearest module-local `t`; it must lie on the page. */
function frameAt(placement: Placement, t: number): number {
  const { pool, offset, frames } = placement;
  const frame = offset + Math.round(t * pool.fps);
  if (frame < 0 || frame >= frames) {
    const from = seconds(-offset / pool.fps);
    const to = seconds((frames - offset) / pool.fps);
    throw new Error(`t=${t} s is outside the frames that can be shown, [${from}, ${to}) s`);
  }
  return frame;
}

function rangeTimes(range: SnapshotOptions["range"]): number[] {
  if (range === undefined) return [];
  const { from, to, count } = range;
  return Array.from({ length: count }, (_, i) => from + (i * (to - from)) / count);
}

/** Seconds as people write them: at most three decimals, no trailing zeros. */
export function seconds(t: number): string {
  return String(Number(t.toFixed(3)) || 0);
}

/**
 * This module's sheets from an earlier run would be mistaken for this run's
 * when it writes fewer; other modules' sheets and every still stay.
 */
async function removeOldSheets(dir: string, tag: string, suffix: string): Promise<void> {
  const literal = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const sheet = new RegExp(`^review-${literal}-(modules|cuts|phone)-\\d+${suffix}\\.png$`);
  const names = await readdir(dir);
  await Promise.all(
    names.filter((name) => sheet.test(name)).map((name) => rm(join(dir, name), { force: true })),
  );
}
