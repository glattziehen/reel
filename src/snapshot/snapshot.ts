import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { withPool, type Pool } from "../browser/pool.ts";
import type { Finding } from "../checks/findings.ts";
import type { ModuleRef } from "../project/config.ts";
import { framesOf } from "../runtime/frames.ts";
import { label, planReview, type ReviewFrame } from "./review.ts";
import {
  captureScale,
  grid,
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

/** Default output directory, inside the project's reel-owned `.reel/`. */
export function snapshotDir(ref: ModuleRef): string {
  return join(ref.projectRoot, ".reel", "snapshots", ref.module);
}

export async function snapshot(ref: ModuleRef, options: SnapshotOptions): Promise<SnapshotResult> {
  if (options.inParent && ref.module === "") {
    throw new Error("the root module has no parent; drop --in-parent");
  }
  const output = resolve(options.output ?? snapshotDir(ref));
  const stillCount = options.at.length + (options.range?.count ?? 0);
  // Sheet captures far outnumber the workers; a few stills need no more workers than stills.
  const workers = options.review ? options.workers : Math.min(options.workers, stillCount);
  const page = options.inParent ? { ...ref, module: "" } : ref;
  return withPool(page, { workers, scale: 1 }, async (pool) => {
    const placement = place(pool, ref, options.inParent);
    const suffix = options.inParent ? "-in-parent" : "";
    const stillFrames = [
      ...new Set([...options.at, ...rangeTimes(options.range)].map((t) => frameAt(placement, t))),
    ];
    const plan = options.review
      ? planReview(pool.modules, pool.fps, placement.frames, placement.scope)
      : { modules: [], cuts: [] };
    const { width, height } = ref.config;
    const captures = [
      ...stillFrames.map((frame) => ({ frame, scale: 1 })),
      ...plan.modules.map(({ frame }) => ({
        frame,
        scale: captureScale("modules", width, height),
      })),
      ...plan.cuts.flatMap((cut) =>
        cut.frames.map(({ frame }) => ({ frame, scale: captureScale("cuts", width, height) })),
      ),
    ];
    const images = await pool.map(captures, (session, { frame, scale }, signal) =>
      session.capture(frame / pool.fps, signal, scale),
    );
    await mkdir(output, { recursive: true });

    const local = (frame: number) => (frame - placement.offset) / pool.fps;
    const stills = await Promise.all(
      stillFrames.map(async (frame, index) => {
        const t = local(frame);
        const path = join(output, `t${seconds(t)}${suffix}.png`);
        await writeFile(path, images[index]!);
        return { t, path };
      }),
    );

    let next = stillFrames.length;
    const tile = (frame: ReviewFrame, mark = false): Tile => ({
      image: images[next++]!,
      label: `t=${seconds(local(frame.frame))}s · ${frame.module}`,
      ...(mark ? { mark } : {}),
    });
    const moduleTiles = plan.modules.map((frame) => tile(frame));
    const cutRows = plan.cuts.map((cut) => ({
      heading: [
        `cut at t=${seconds(local(cut.frame))}s`,
        ...(cut.ends.length > 0 ? [`ends ${cut.ends.join(", ")}`] : []),
        ...(cut.starts.length > 0 ? [`starts ${cut.starts.join(", ")}`] : []),
      ].join(" · "),
      tiles: cut.frames.map((frame) => tile(frame, frame.frame === cut.frame)),
    }));
    const about = `${label(ref.module)}${options.inParent ? " in its parent" : ""} · ${width}×${height} at ${pool.fps} fps`;
    const size = { width, height };
    const kind = (kind: SheetKind, title: string, rows: Row[]) =>
      paginate(kind, `${title} · ${about}`, size, rows).map((sheet) => ({ kind, sheet }));
    const sheets = options.review
      ? [
          ...kind("modules", "module sheet", grid("modules", moduleTiles)),
          ...kind("cuts", "cut strip", cutRows),
          ...kind("phone", "phone sheet, 360 px wide", grid("phone", moduleTiles)),
        ]
      : [];
    const shots = await pool.map(sheets, (session, { sheet }) =>
      session.screenshotHtml(sheetHtml(sheet), sheetWidth(sheet)),
    );
    if (options.review) await removeOldSheets(output, suffix);
    const counts = new Map<SheetKind, number>();
    const sheetPaths = await Promise.all(
      sheets.map(async ({ kind }, index) => {
        const number = (counts.get(kind) ?? 0) + 1;
        counts.set(kind, number);
        // Zero-padded so the files list in order.
        const digits = String(sheets.filter((sheet) => sheet.kind === kind).length).length;
        const path = join(
          output,
          `review-${kind}-${String(number).padStart(digits, "0")}${suffix}.png`,
        );
        await writeFile(path, shots[index]!);
        return path;
      }),
    );
    return { stills, sheets: sheetPaths, findings: pool.findings() };
  });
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

/** Sheets from an earlier run would be mistaken for this one's when it writes fewer. */
async function removeOldSheets(dir: string, suffix: string): Promise<void> {
  const sheet = new RegExp(`^review-(modules|cuts|phone)-\\d+${suffix}\\.png$`);
  const names = await readdir(dir);
  await Promise.all(
    names.filter((name) => sheet.test(name)).map((name) => rm(join(dir, name), { force: true })),
  );
}
