// Frame extraction for <video>: FFmpeg decodes the frames each clip shows
// into .reel/cache/video/<content-hash>/<index>.jpg, once per source file,
// shared by every run, fps and range that needs them. See plan: Media.
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import type { BigIntStats } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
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
import { mediaOrigin, videoClips, type VideoClip } from "./clips.ts";
import { locateMedia, missingMedia } from "./files.ts";
import { withLock } from "./lock.ts";

/** The cache directory, relative to the project root. */
export const VIDEO_CACHE = ".reel/cache/video";

/** URL path under which the server serves the cache's frames, with a trailing slash. */
export const FRAMES_PATH = "/__reel/video/";

/** What `index.json` records about a source: everything capture needs besides the frames. */
export type Probe = { pts: number[]; end: number; width: number; height: number };

/** Frames in a run of at least this many are split across FFmpeg processes. */
const MIN_CHUNK = 48;

/** Two needed ranges closer than this are extracted as one, saving a seek. */
const MERGE_GAP = 30;

/** Another run may extract a long source for minutes; waiting longer means something is wrong. */
const LOCK_TIMEOUT_MS = 10 * 60_000;

/** The source cannot be decoded: a finding about the user's file, not a failure of reel. */
export class SourceError extends Error {}

/**
 * Probes every `<video>` source of the video and makes sure the frames it
 * shows on `spans`, the frames a command captures, exist in the cache under
 * `cacheRoot` (default `root`, where sources are found), extracting what is missing, files in parallel. A source no clip
 * shows in `spans` is probed but not extracted, so its element keeps its
 * size. Returns the frame sources for the page; a missing or undecodable
 * file gets `null` and a finding. A failure of the cache itself
 * (permissions, a full disk) throws, naming the path.
 */
export async function prepareVideos(
  root: string,
  info: VideoInfo,
  spans: Samples[],
  cacheRoot = root,
): Promise<{ sources: FrameSources; findings: Finding[] }> {
  // The first <video> of each file names it in findings.
  const files = new Map<string, Pick<Finding, "file" | "line">>();
  for (const media of info.media) {
    if (media.kind === "video" && !files.has(media.src)) files.set(media.src, mediaOrigin(media));
  }
  const clips = videoClips(info, spans);
  const findings: Finding[] = [];
  const sources: FrameSources = {};
  const limit = limiter(availableParallelism());
  await Promise.all(
    [...files].map(async ([src, at]) => {
      const uses = clips.filter((clip) => clip.src === src);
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
        const probe = await withLock(join(dir, "lock"), lock, async () => {
          const probe = await probeSource(source);
          await extract(source, probe, neededRanges(probe, uses, info.fps), limit);
          return probe;
        });
        sources[src] = { dir: `${FRAMES_PATH}${hash}/`, ...probe } satisfies FrameSource;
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
    ]).catch((error: Error) => {
      throw new SourceError(error.message);
    });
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
 * Extracts every frame of `ranges` not yet in the cache entry. Each run of
 * missing frames is split into chunks for separate FFmpeg processes, each
 * writing into its own temporary directory and renaming finished frames
 * into place, so the cache never holds a partial frame. Returns only once
 * every chunk has stopped, so the caller's lock covers all of them.
 */
async function extract(
  source: Source,
  probe: Probe,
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
  const have = new Set(entries);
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
    chunks.map((chunk) => limit(() => extractChunk(source, probe, chunk))),
  );
  const failed = settled.find((result) => result.status === "rejected");
  if (failed !== undefined) throw failed.reason;
}

async function extractChunk(
  source: Source,
  probe: Probe,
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
      `scale=${probe.width}:${probe.height}:out_color_matrix=bt601:out_range=full,setsar=1,setpts=N`,
      "-q:v",
      "2",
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
        cacheIo(join(source.dir, name), () => rename(join(temp, name), join(source.dir, name))),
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

async function writeAtomically(path: string, content: string): Promise<void> {
  const temp = `${path}.${process.pid}-${randomBytes(4).toString("hex")}`;
  await writeFile(temp, content);
  await rename(temp, path);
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

/** Runs a tool and returns its stdout; rejects with its stderr when it fails. */
export function run(tool: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(tool, args, { stdio: ["ignore", "pipe", "pipe"] });
    const out: Buffer[] = [];
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.once("error", (error: NodeJS.ErrnoException) =>
      reject(error.code === "ENOENT" ? new Error(`${tool} is not on PATH; install FFmpeg`) : error),
    );
    child.once("close", (code, signal) => {
      if (code === 0) {
        resolve(Buffer.concat(out).toString());
        return;
      }
      const last = stderr.trim().split("\n").at(-1);
      reject(new Error(last || `${tool} exited with ${signal ?? `code ${code}`}`));
    });
  });
}
