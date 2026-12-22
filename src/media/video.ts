// Frame extraction for <video>: FFmpeg decodes the frames each clip shows
// into .reel/cache/video/<content-hash>/<index>.jpg, once per source file,
// shared by every run, fps and range that needs them. Frames for a render,
// sharpened and at twice the size, are kept beside them in <content-hash>/2x/.
import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import type { BigIntStats } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import type { VideoInfo } from "../browser/session.ts";
import type { Finding } from "../checks/findings.ts";
import {
  sampleAt,
  sampleIndices,
  sourceFrameAt,
  sourceTime,
  type Samples,
} from "../runtime/frames.ts";
import type { FrameSource, FrameSources } from "../runtime/media.ts";
import { videoClips, type VideoClip } from "./clips.ts";
import { locateMedia, missingMedia } from "./files.ts";
import { writeAtomically } from "../temp.ts";
import { run } from "../tools.ts";
import { withLock } from "./lock.ts";

/** The cache directory, relative to the project root. */
export const VIDEO_CACHE = ".reel/cache/video";

/** URL path under which the server serves the cache's frames, with a trailing slash. */
export const FRAMES_PATH = "/__reel/video/";

/** What `index.json` records about a source: everything capture needs besides the frames. */
export type Probe = { pts: number[]; end: number; width: number; height: number };

/**
 * Prepares a frame for a 2× capture that is halved with bilinear, which mixes
 * each pixel with its neighbours as 1:6:1, across and down. First luma is
 * sharpened by the inverse of that, cut to 5×5 weights, so the blur returns
 * it as it was, except where black or white leaves no room to sharpen. Then each pixel is copied into 2×2, since Chromium's smooth
 * enlarging would mix neighbours again. The 4:2:0 chroma of the enlarged
 * frame holds one sample per pixel of the source. Sharpening the capture
 * instead would sharpen text with it, and make it jiggle.
 */
const SHARPEN = [3, -16, 90, -16, 3];
const FOR_HALVING =
  `format=yuvj444p,convolution=0m='${SHARPEN.flatMap((a) => SHARPEN.map((b) => a * b)).join(" ")}':0rdiv=1/4096,` +
  "scale=2*iw:2*ih:flags=neighbor,scale=flags=area,format=yuvj420p";

/** Default rounding in the change to full range cost renders 1 to 5 dB against the source. */
const EXACT = "flags=bicubic+accurate_rnd";

/** Frames in a run of at least this many are split across FFmpeg processes. */
const MIN_CHUNK = 48;

/** Two needed ranges closer than this are extracted as one, saving a seek. */
const MERGE_GAP = 30;

/** Another run may extract a long source for minutes; waiting longer means something is wrong. */
const LOCK_TIMEOUT_MS = 10 * 60_000;

/** The source cannot be decoded: a finding about the user's file, not a failure of reel. */
export class SourceError extends Error {}

/**
 * Probes every `<video>` source whose clip shows on `spans`, the frames a
 * command captures, and makes sure the frames it shows there and on
 * `visits`, frames only seeked, exist in the cache under `cacheRoot`
 * (default `root`, where sources are found), extracting what is missing,
 * files in parallel. A source no clip shows on `spans` is not read at all:
 * no capture displays it, so a broken or half-written file cannot matter.
 * Returns the frame sources for the page; a missing or undecodable file
 * gets `null` and a finding. A failure of the cache itself (permissions, a
 * full disk) throws, naming the path. `halved`, for 2× captures that
 * a render halves, extracts footage as `FOR_HALVING` says.
 */
export async function prepareVideos(
  root: string,
  info: VideoInfo,
  spans: Samples[],
  visits: Samples[] = [],
  cacheRoot = root,
  halved = false,
): Promise<{ sources: FrameSources; findings: Finding[] }> {
  const clips = videoClips(info, spans);
  const seeked = [...clips, ...videoClips(info, visits)];
  // The first <video> that shows each file names it in findings.
  const files = new Map<string, Pick<Finding, "file" | "line">>();
  for (const clip of clips) if (!files.has(clip.src)) files.set(clip.src, clip.at);
  const findings: Finding[] = [];
  const sources: FrameSources = {};
  const limit = limiter(availableParallelism());
  await Promise.all(
    [...files].map(async ([src, at]) => {
      const uses = seeked.filter((clip) => clip.src === src);
      const located = await locateMedia(root, src);
      if ("problem" in located) {
        sources[src] = null;
        findings.push(missingMedia("video", located, at));
        return;
      }
      try {
        const { hash, identity } = await contentHash(cacheRoot, located.real);
        const dir = join(cacheRoot, VIDEO_CACHE, hash);
        await cacheIo(dir, () => mkdir(dir, { recursive: true }));
        const source = { file: located.real, src: located.path, dir, identity };
        const lock = { timeoutMs: LOCK_TIMEOUT_MS, holder: "another reel extracting this video" };
        const { probe, density } = await withLock(join(dir, "lock"), lock, async () => {
          const probe = await probeSource(source);
          // Footage larger than the video already has a pixel for most captured ones.
          const fits = probe.width <= info.width && probe.height <= info.height;
          const density = halved && fits ? 2 : 1;
          const ranges = neededRanges(probe, uses, info.fps);
          await extract(source, probe, framesOf(dir, density), ranges, limit);
          return { probe, density } as const;
        });
        const url = `${FRAMES_PATH}${hash}/${density === 2 ? "2x/" : ""}`;
        sources[src] = { dir: url, density, ...probe } satisfies FrameSource;
      } catch (error) {
        if (!(error instanceof SourceError)) throw error;
        sources[src] = null;
        findings.push({
          code: "media_unreadable",
          severity: "error",
          ...at,
          message: `video ${located.path} cannot be decoded: ${error.message}`,
          fix: "re-encode it to a format FFmpeg reads, e.g. `ffmpeg -i in -c:v libx264 out.mp4`",
        });
      }
    }),
  );
  return { sources, findings };
}

/** A source file and the cache entry for its content. */
type Source = { file: string; src: string; dir: string; identity: string };

/** One set of a source's extracted frames: `density` JPEG pixels per pixel of the source, each way. */
type FrameSet = { dir: string; density: 1 | 2 };

const framesOf = (entry: string, density: 1 | 2): FrameSet => ({
  dir: density === 2 ? join(entry, "2x") : entry,
  density,
});

/**
 * Indexes of source frames the clips show, as inclusive ranges, merged when
 * they overlap or nearly touch. A clip's source time only grows with its
 * frames, so its first and last shown samples bound what it needs; a render
 * above the video's fps samples between frames, where a faster source shows
 * frames that no whole frame does.
 */
export function neededRanges(probe: Probe, clips: VideoClip[], fps: number): [number, number][] {
  const ranges: [number, number][] = [];
  for (const clip of clips) {
    const at = (frame: number) => {
      const s = sourceTime(frame, clip.start, clip.frames, clip.trim, fps);
      return s === undefined ? -1 : sourceFrameAt(probe.pts, probe.end, s, clip.trim.hold);
    };
    const { from, to } = sampleIndices(clip.frames);
    const frame = (index: number) => sampleAt(clip.frames, index);
    let first = from;
    // Before the source's first frame nothing shows; past its end nothing more will.
    while (first < to && at(frame(first)) < 0) {
      const s = sourceTime(frame(first), clip.start, clip.frames, clip.trim, fps);
      if (s === undefined || s >= probe.end) break;
      first++;
    }
    let last = to - 1;
    while (last >= first && at(frame(last)) < 0) last--;
    if (last < first) continue;
    ranges.push([at(frame(first)), at(frame(last))]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const range of ranges) {
    const previous = merged.at(-1);
    if (previous !== undefined && range[0] <= previous[1] + MERGE_GAP) {
      previous[1] = Math.max(previous[1], range[1]);
    } else {
      merged.push([...range]);
    }
  }
  return merged;
}

/**
 * The cache key of a file: the SHA-256 of its content. Hashing a large file
 * takes seconds, so the hash is remembered under the file's identity: path,
 * size, inode, device, and modification and change times. Restoring an old
 * mtime after a write still changes the change time, so a warm run costs one
 * `stat` and one small read and never serves another file's frames.
 */
async function contentHash(
  root: string,
  real: string,
): Promise<{ hash: string; identity: string }> {
  const identity = identityOf(real, await stat(real, { bigint: true }));
  const statKey = createHash("sha1").update(identity).digest("hex");
  const keys = join(root, VIDEO_CACHE, "keys");
  const keyFile = join(keys, statKey);
  const known = await readFile(keyFile, "utf8").catch(() => undefined);
  if (known !== undefined && /^[0-9a-f]{32}$/.test(known)) return { hash: known, identity };
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(real)) hash.update(chunk as Buffer);
  const digest = hash.digest("hex").slice(0, 32);
  await assertUnchanged({ file: real, src: real, dir: keys, identity });
  await cacheIo(keys, async () => {
    await mkdir(keys, { recursive: true });
    await writeAtomically(keyFile, digest);
  });
  return { hash: digest, identity };
}

function identityOf(real: string, info: BigIntStats): string {
  return JSON.stringify(
    [real, info.size, info.mtimeNs, info.ctimeNs, info.ino, info.dev].map(String),
  );
}

/**
 * Throws when the source changed since it was hashed: what was read from it
 * may belong to other content, so nothing read is published under its hash.
 */
async function assertUnchanged(source: Source): Promise<void> {
  const info = await stat(source.file, { bigint: true }).catch(() => undefined);
  if (info === undefined || identityOf(source.file, info) !== source.identity) {
    throw new Error(`${source.src} changed while reel was reading it; run the command again`);
  }
}

/** The source's frame times and display size, from `index.json` or ffprobe. */
async function probeSource(source: Source): Promise<Probe> {
  const index = join(source.dir, "index.json");
  const cached = await readFile(index, "utf8").catch(() => undefined);
  if (cached !== undefined) return JSON.parse(cached) as Probe;
  const probe = await probeFile(source.file);
  await assertUnchanged(source);
  await cacheIo(index, () => writeAtomically(index, JSON.stringify(probe)));
  return probe;
}

/**
 * The frame times and display size of the video file at `file`. Throws
 * `SourceError` for a file FFmpeg cannot read as video.
 */
export async function probeFile(file: string): Promise<Probe> {
  const ffprobe = (entries: string) =>
    run("ffprobe", [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      `format=start_time:stream=width,height,sample_aspect_ratio,time_base,avg_frame_rate:stream_side_data=rotation:${entries}`,
      "-of",
      "json",
      file,
    ]).then(
      ({ stdout }) => stdout.toString(),
      (error: Error) => {
        throw new SourceError(error.message);
      },
    );
  // Packets are read without decoding. A container that stores no timestamp
  // for some (B-frames in AVI) is decoded instead, so the index follows the
  // frames FFmpeg will extract.
  return (
    parseProbe(await ffprobe("packet=pts,duration,flags")) ??
    parseProbe(await ffprobe("frame=best_effort_timestamp,duration"))!
  );
}

type FfprobeOutput = {
  format?: { start_time?: string };
  streams?: {
    width?: number;
    height?: number;
    sample_aspect_ratio?: string;
    time_base?: string;
    avg_frame_rate?: string;
    side_data_list?: { rotation?: number }[];
  }[];
  packets?: { pts?: number; duration?: number; flags?: string }[];
  frames?: { best_effort_timestamp?: number; duration?: number }[];
};

/**
 * Frame times count from the container's start time, as FFmpeg's `-ss` and
 * players do, so a source whose first timestamp is not 0 still starts at 0
 * and its sound stays in sync. Packets are in decode order; sorting their
 * timestamps gives presentation order. Packets flagged `D` are cut by an edit
 * list and never shown. `undefined` when a packet that is shown has no
 * timestamp: then only decoded frames tell the times.
 */
export function parseProbe(json: string): Probe | undefined {
  const parsed = JSON.parse(json) as FfprobeOutput;
  const stream = parsed.streams?.[0];
  if (stream === undefined || stream.width === undefined || stream.height === undefined) {
    throw new SourceError("it has no video stream");
  }
  const [num, den] = ratio(stream.time_base ?? "");
  const start = Number(parsed.format?.start_time ?? 0) || 0;
  const rate = ratio(stream.avg_frame_rate ?? "");
  const fallback = rate[0] > 0 ? rate[1] / rate[0] : 0;
  let end = 0;
  const pts: number[] = [];
  const timed =
    parsed.frames?.map((frame) => ({
      pts: frame.best_effort_timestamp,
      duration: frame.duration,
    })) ??
    parsed.packets?.filter((packet) => !packet.flags?.includes("D")) ??
    [];
  for (const packet of timed) {
    if (packet.pts === undefined) {
      if (parsed.frames === undefined) return undefined;
      continue;
    }
    const time = (packet.pts * num) / den - start;
    pts.push(time);
    end = Math.max(end, time + (packet.duration ? (packet.duration * num) / den : fallback));
  }
  if (pts.length === 0) throw new SourceError("it has no video frames");
  pts.sort((a, b) => a - b);
  const [sarNum, sarDen] = ratio(stream.sample_aspect_ratio ?? "1:1");
  const sar = sarNum > 0 && sarDen > 0 ? sarNum / sarDen : 1;
  let width = Math.round(stream.width * sar);
  let height = stream.height;
  // FFmpeg turns frames upright when it decodes them; the display size follows.
  const rotation = stream.side_data_list?.find((data) => data.rotation !== undefined)?.rotation;
  if (rotation !== undefined && Math.abs(rotation) % 180 === 90) [width, height] = [height, width];
  return { pts, end, width, height };
}

function ratio(text: string): [number, number] {
  const [a, b] = text.split(/[/:]/).map(Number);
  return Number.isFinite(a) && Number.isFinite(b) && b !== 0 ? [a!, b!] : [0, 1];
}

/**
 * Extracts every frame of `ranges` not yet in `frames`. Each run of
 * missing frames is split into chunks for separate FFmpeg processes, each
 * writing into its own temporary directory and renaming finished frames
 * into place, so the cache never holds a partial frame. Returns only once
 * every chunk has stopped, so the caller's lock covers all of them.
 */
async function extract(
  source: Source,
  probe: Probe,
  frames: FrameSet,
  ranges: [number, number][],
  limit: Limiter,
): Promise<void> {
  const entries = await cacheIo(source.dir, () => readdir(source.dir));
  // A run that crashed left its temporary directory; nobody else can own it under the lock.
  await Promise.all(
    entries
      .filter((name) => name.startsWith("tmp-"))
      .map((name) =>
        cacheIo(join(source.dir, name), () =>
          rm(join(source.dir, name), { recursive: true, force: true }),
        ),
      ),
  );
  const have = await cacheIo(frames.dir, async () => {
    await mkdir(frames.dir, { recursive: true });
    return new Set(await readdir(frames.dir));
  });
  const runs: [number, number][] = [];
  for (const [first, last] of ranges) {
    for (let index = first; index <= last; index++) {
      if (have.has(`${index}.jpg`)) continue;
      const run = runs.at(-1);
      if (run !== undefined && run[1] === index - 1) run[1] = index;
      else runs.push([index, index]);
    }
  }
  const chunks = runs.flatMap(([first, last]) => {
    const count = Math.max(
      1,
      Math.min(availableParallelism(), Math.floor((last - first + 1) / MIN_CHUNK)),
    );
    const length = last - first + 1;
    return Array.from({ length: count }, (_, i): [number, number] => [
      first + Math.floor((i * length) / count),
      first + Math.floor(((i + 1) * length) / count) - 1,
    ]);
  });
  const settled = await Promise.allSettled(
    chunks.map((chunk) => limit(() => extractChunk(source, probe, frames, chunk))),
  );
  const failed = settled.find((result) => result.status === "rejected");
  if (failed !== undefined) throw failed.reason;
}

async function extractChunk(
  source: Source,
  probe: Probe,
  frames: FrameSet,
  [wanted, last]: [number, number],
): Promise<void> {
  // A seek cannot tell frames with one timestamp apart: start at the first of them.
  let first = wanted;
  while (first > 0 && probe.pts[first - 1]! >= probe.pts[first]!) first--;
  const temp = join(source.dir, `tmp-${process.pid}-${randomBytes(4).toString("hex")}`);
  await cacheIo(temp, () => mkdir(temp));
  try {
    // An accurate seek drops frames before the seek point, so seeking halfway
    // between the frame before `first` and `first` makes `first` the first
    // frame out, whatever the frame rate or timestamp rounding.
    const seek =
      first === 0 ? [] : ["-ss", ((probe.pts[first - 1]! + probe.pts[first]!) / 2).toFixed(6)];
    await run("ffmpeg", [
      "-hide_banner",
      "-loglevel",
      "error",
      "-nostdin",
      ...seek,
      "-i",
      source.file,
      "-map",
      "0:v:0",
      "-frames:v",
      String(last - first + 1),
      "-fps_mode",
      "passthrough",
      // The source's own clock: its timestamps are distinct, so the image
      // muxer never sees two frames on one tick, which a coarser default
      // time base can produce after a seek, dropping frames.
      "-enc_time_base",
      "demux",
      // Square pixels at the display size; JPEG's BT.601 full-range colour,
      // which the browser assumes when it decodes the file. Then each frame
      // its own timestamp: frames that share one in the source reached the
      // JPEG encoder with equal timestamps in about 1 run of 10 under load,
      // and it stopped with "Invalid pts". Files are named by sequence, not
      // by timestamp, so nothing reads them.
      "-vf",
      `scale=${probe.width}:${probe.height}:out_color_matrix=bt601:out_range=full${frames.density === 2 ? `:${EXACT},${FOR_HALVING}` : ""},setsar=1,setpts=N`,
      // Halving averages the copies of a pixel and with them the noise of
      // JPEG, so 3 at 2× comes back closer to the source than 2 at 1×.
      "-q:v",
      frames.density === 2 ? "3" : "2",
      "-start_number",
      String(first),
      "-f",
      "image2",
      join(temp, "%d.jpg"),
    ]).catch((error: Error) => {
      // FFmpeg names the output file when writing it fails; anything else is the source.
      if (error.message.includes(temp)) {
        throw new Error(`cannot write extracted frames to ${temp}: ${error.message}`);
      }
      throw new SourceError(error.message);
    });
    const written = new Set(await cacheIo(temp, () => readdir(temp)));
    for (let index = first; index <= last; index++) {
      if (!written.has(`${index}.jpg`)) {
        throw new SourceError(`FFmpeg decoded no frame ${index} of ${probe.pts.length}`);
      }
    }
    await assertUnchanged(source);
    await Promise.all(
      [...written].map((name) =>
        cacheIo(join(frames.dir, name), () => rename(join(temp, name), join(frames.dir, name))),
      ),
    );
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

/** Runs a file operation on the cache; a failure says which path and why. */
async function cacheIo<T>(path: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    throw new Error(
      `cannot use the video cache at ${path}${code === undefined ? "" : ` (${code})`}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

type Limiter = <T>(work: () => Promise<T>) => Promise<T>;

/** Runs at most `count` pieces of work at a time. */
export function limiter(count: number): Limiter {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async (work) => {
    if (active >= count) await new Promise<void>((resume) => waiting.push(resume));
    active++;
    try {
      return await work();
    } finally {
      active--;
      waiting.shift()?.();
    }
  };
}
