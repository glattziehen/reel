// `reel frames <file>`: a source file's frames on a sheet, with a grid in
// the source's own pixels and the times where its picture changes, so the
// agent can choose `#t=` times, holds and `zoom` regions before placing it.
// See plan: Agent surface: Eyes, Footage.
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { basename, join } from "node:path";
import { chromium } from "playwright";
import type { Finding } from "../checks/findings.ts";
import { sourceFrameAt } from "../runtime/frames.ts";
import { limiter, probeFile, SourceError, type Probe } from "../media/video.ts";
import { makeTempDir, removeTempDir } from "../temp.ts";
import { findChanges, type Change } from "./changes.ts";
import { publish } from "./frames.ts";
import {
  captureScale,
  paginate,
  SHEET_BUDGET,
  sheetHtml,
  sheetWidth,
  type Sheet,
} from "./sheets.ts";

export type FootageOptions = {
  /** Seconds of the file to show. */
  at?: number[];
  /** `count` times spread over `[from, to]` seconds. */
  range?: { from: number; to: number; count: number };
  output: string;
};

export type FootageResult = {
  /** Absolute paths of the images written. */
  sheets: string[];
  /** Time of each frame shown, in seconds of the file. */
  times: number[];
  /** Display size of a frame, in the source's pixels. */
  width: number;
  height: number;
  duration: number;
  /** Where the picture changes; only in the overview, which decodes the whole file to find them. */
  changes?: Change[];
  findings: Finding[];
};

/** Frames the overview shows at least: changes are few in a calm recording. */
const OVERVIEW_MIN = 6;
/** Frames the overview shows at most: the first, the last, and the largest changes. */
const OVERVIEW_MAX = 16;
/** Files of an earlier run, which this run replaces: only names it writes. */
const FOOTAGE_FILE = /^footage-(\d+|\d+\.\d+s)\.png$/;

/** Writes the sheet of the video file at `file`; a file FFmpeg cannot read is a `SourceError`. */
export async function footageFrames(file: string, options: FootageOptions): Promise<FootageResult> {
  const probe = await probeFile(file);
  const chosen = options.at !== undefined || options.range !== undefined;
  const changes = chosen ? undefined : await findChanges(file, probe);
  const asked =
    changes === undefined
      ? [...(options.at ?? []), ...spread(options.range, probe.pts.length)]
      : overview(probe, changes);
  const indexes = [...new Set(asked.map((t) => frameAt(probe, t)))].sort((a, b) => a - b);
  const single = indexes.length === 1;
  const scale = single
    ? Math.min(1, Math.sqrt((SHEET_BUDGET * 0.8) / (probe.width * probe.height)))
    : captureScale("frames", probe.width, probe.height);
  const size = {
    width: Math.max(1, Math.round(probe.width * scale)),
    height: Math.max(1, Math.round(probe.height * scale)),
  };
  const limit = limiter(availableParallelism());
  const images = await Promise.all(
    indexes.map((index) => limit(() => frameImage(file, probe, index, size))),
  );
  const grid = { width: probe.width, height: probe.height };
  const tiles = indexes.map((index, i) => ({
    image: images[i]!,
    label: `${time(probe, probe.pts[index]!)}s`,
    grid,
  }));
  const about = `${basename(file)} · ${probe.width}×${probe.height} · ${probe.end.toFixed(2)} s · grid in source pixels`;
  const sheets: { name: string; sheet: Sheet }[] = single
    ? [
        {
          name: `footage-${time(probe, probe.pts[indexes[0]!]!)}s.png`,
          sheet: {
            kind: "frames",
            title: about,
            tile: size,
            columns: 1,
            text: { caption: 1, heading: 1 },
            rows: [{ tiles }],
          },
        },
      ]
    : paginate("frames", about, probe, [{ tiles }]).map((sheet, i) => ({
        name: `footage-${i + 1}.png`,
        sheet,
      }));
  const browser = await chromium.launch();
  let pngs: Buffer[];
  try {
    const page = await browser.newPage();
    pngs = [];
    for (const { sheet } of sheets) {
      await page.setViewportSize({ width: sheetWidth(sheet), height: 1 });
      await page.setContent(sheetHtml(sheet));
      pngs.push(await page.screenshot({ fullPage: true }));
    }
  } finally {
    await browser.close();
  }
  await mkdir(options.output, { recursive: true });
  const staging = await makeTempDir(".staging-", options.output);
  try {
    await Promise.all(sheets.map(({ name }, i) => writeFile(join(staging, name), pngs[i]!)));
    await publish(
      options.output,
      staging,
      sheets.map(({ name }) => name),
      FOOTAGE_FILE,
    );
  } finally {
    await removeTempDir(staging);
  }
  return {
    sheets: sheets.map(({ name }) => join(options.output, name)),
    times: indexes.map((index) => Number(time(probe, probe.pts[index]!))),
    width: probe.width,
    height: probe.height,
    duration: Math.round(probe.end * 1000) / 1000,
    ...(changes === undefined
      ? {}
      : {
          changes: changes.map((change) => ({
            ...change,
            t0: Number(time(probe, change.t0)),
            t1: Number(time(probe, change.t1)),
          })),
        }),
    findings: [],
  };
}

/** The first frame, the settled picture after each change (the largest, when many), and the last. */
function overview(probe: Probe, changes: Change[]): number[] {
  const largest = [...changes]
    .sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h)
    .slice(0, OVERVIEW_MAX - 2);
  const times = [0, ...largest.map((change) => change.t1), probe.pts.at(-1)!];
  const shown = new Set(times.map((t) => frameAt(probe, t)));
  // Frames that share a timestamp are one frame to a time lookup.
  const selectable = [...new Set(probe.pts.map((t) => frameAt(probe, t)))];
  const wanted = Math.min(OVERVIEW_MIN, selectable.length);
  // Evenly spread times first; on footage of uneven rate several may land
  // on one frame, so then evenly spread frames, which always add one.
  for (const t of spread({ from: 0, to: probe.pts.at(-1)!, count: wanted }, wanted)) {
    if (shown.size < wanted) shown.add(frameAt(probe, t));
  }
  for (let k = 0; shown.size < wanted; k++) {
    const pick = selectable.filter((index) => !shown.has(index));
    shown.add(pick[Math.floor((k * pick.length) / wanted) % pick.length]!);
  }
  return [...shown].map((index) => probe.pts[index]!);
}

/** `count` times evenly spread over `[from, to]`, both included; never more than `frames`. */
function spread(range: FootageOptions["range"], frames: number): number[] {
  if (range === undefined) return [];
  const count = Math.min(range.count, frames);
  if (count === 1) return [range.from];
  return Array.from(
    { length: count },
    (_, i) => range.from + (i * (range.to - range.from)) / (count - 1),
  );
}

/** The frame showing at second `t`, as a `<video>` shows it; the first or last outside the file. */
function frameAt(probe: Probe, t: number): number {
  const index = sourceFrameAt(probe.pts, probe.end, t, true);
  return Math.max(0, index);
}

/**
 * A frame's time rounded up to the millisecond, or finer where frames lie
 * closer, so that copied into `#t=` or `--at` it names that frame: 1.0333…
 * is 1.034, which names the frame at 1.0333… and not the one before.
 */
function time(probe: Probe, t: number): string {
  // Frame lookup treats times within 1 µs as equal, so finer digits cannot help past 9.
  const frame = frameAt(probe, t);
  for (let digits = 3; digits <= 9; digits++) {
    const scale = 10 ** digits;
    const text = (Math.ceil(t * scale - 1e-6) / scale).toFixed(digits);
    if (frameAt(probe, Number(text)) === frame) return text;
  }
  return String(t);
}

/** Frame `index` of `file` as a PNG of `size`, decoded with the accurate seek extraction uses. */
function frameImage(
  file: string,
  probe: Probe,
  index: number,
  size: { width: number; height: number },
): Promise<Buffer> {
  // Halfway between the frame before and this one: an accurate seek makes it
  // the first out. Frames that share a timestamp cannot be told apart by a
  // seek, so it starts at the first of them and picks this one by count.
  let first = index;
  while (first > 0 && probe.pts[first - 1]! >= probe.pts[first]!) first--;
  const seek =
    first === 0 ? [] : ["-ss", ((probe.pts[first - 1]! + probe.pts[first]!) / 2).toFixed(6)];
  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-nostdin",
    ...seek,
    "-i",
    file,
    "-map",
    "0:v:0",
    "-frames:v",
    "1",
    "-vf",
    `select=eq(n\\,${index - first}),scale=${size.width}:${size.height}:flags=lanczos,setsar=1`,
    "-f",
    "image2pipe",
    "-c:v",
    "png",
    "-",
  ];
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", args, { stdio: ["ignore", "pipe", "pipe"] });
    const out: Buffer[] = [];
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.once("error", reject);
    child.once("close", (code) => {
      const png = Buffer.concat(out);
      if (code === 0 && png.length > 0) resolve(png);
      else reject(new SourceError(stderr.trim().split("\n").at(-1) || `no frame ${index}`));
    });
  });
}
