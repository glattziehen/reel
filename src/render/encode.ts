import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { withPool } from "../browser/pool.ts";
import type { ImageFormat, Session, VideoInfo } from "../browser/session.ts";
import { FindingsError, type Finding } from "../checks/findings.ts";
import { trackLevels } from "../audio/track.ts";
import { audioTracks } from "../media/clips.ts";
import {
  rangeFromEnd,
  rangeLength,
  sampleAt,
  sampleIndices,
  type Samples,
  type Window,
} from "../runtime/frames.ts";
import type { ClipInfo } from "../runtime/index.ts";
import { untilAborted } from "../abort.ts";
import { makeTempDir, removeTempDir } from "../temp.ts";
import { planMix, readyTracks, type MixPlan } from "./audio.ts";

export type RenderOptions = {
  /** The name of the project's video to render. */
  video: string;
  output: string;
  /** Frames `[a, b]`, inclusive, of the video or of `scene` (negative: from its end); all of them when absent. */
  range?: [number, number];
  /** Name of the clip to render alone, with `range` local to it. */
  scene?: string;
  workers: number;
  quality: Quality;
  /**
   * Output pixels per CSS pixel: 2 renders a 1920×1080 video at 3840×2160
   * with the same layout. At least 1; only with `full`.
   */
  scale: number;
  /**
   * Captured pixels per CSS pixel, at least `scale`; default the larger of
   * 2 and `scale`. Only with `full`.
   */
  capture?: number;
  /**
   * Frames per second of the output; default the video's fps. Another rate
   * samples the same timeline more or less densely: at twice the fps, video
   * frames 0, 0.5, 1, …
   */
  fps?: number;
  codec?: "h264" | "av1";
  crf?: number;
  preset?: string;
  /**
   * Called with the MP4 frames captured and handed to FFmpeg so far, across all
   * workers, and how many there are: first with 0 once the browsers have
   * booted, then after each frame.
   */
  progress?: (done: number, total: number) => void;
};

/**
 * `full`: captured at `capture` and scaled down once by FFmpeg, so text
 * that moves or scales slowly lands nearer its exact position. `draft`:
 * captured at half resolution. The CSS viewport is the video's size in both.
 */
export type Quality = "draft" | "full";

/**
 * The highest `fps` a render takes: above any display's rate, and far below
 * where FFmpeg stops keeping the rate it is given.
 */
export const MAX_FPS = 240;

/**
 * Captured pixels per CSS pixel. A full render defaults to at least 2: a 1×
 * capture made slow text motion jiggle.
 */
function captureScale(options: RenderOptions): number {
  if (options.quality === "draft") {
    if (options.scale !== 1 || options.capture !== undefined) {
      throw new Error("a draft renders at scale 1 and its own capture");
    }
    return 0.5;
  }
  const capture = options.capture ?? Math.max(2, options.scale);
  // A capture below the output would be enlarged: blur, not detail.
  if (capture < options.scale)
    throw new Error(`capture ${capture} is below scale ${options.scale}`);
  return capture;
}

export type RenderResult = {
  path: string;
  quality: Quality;
  /** Frames per second of the output. */
  fps: number;
  /** Frames in the output: the video's frames rendered, times `fps` over the video's fps. */
  frames: number;
  /** Length of the encoded video. */
  seconds: number;
  findings: Finding[];
};

/**
 * How each render mode captures; the format decides FFmpeg's decoder and
 * colour conversion too.
 */
const CAPTURE_FORMAT: Record<Quality, ImageFormat> = { full: "jpeg", draft: "jpeg" };

export type Encoding = {
  format: ImageFormat;
  /** Frames per second of the output. */
  fps: number;
  /** The video frame, possibly fractional, that output frame `index` shows. */
  frameAt: (index: number) => number;
  encoderArgs: string[];
  /** The output size, when frames are captured larger and must be scaled down to it. */
  downscale?: { width: number; height: number };
};

/**
 * x264's threads for an output of `pixels`: one per 1920×1080. Every worker
 * runs its own encoder, so at 1080p one thread keeps up with the 2× capture
 * and saved 21–37% of FFmpeg's CPU against x264's default of 1.5 per core,
 * with the same size and quality. At 4K one thread took 320 ms a frame,
 * slower than the capture.
 */
export function encoderThreads(pixels: number): number {
  return Math.max(1, Math.ceil(pixels / (1920 * 1080)));
}

export function encoderArgs(
  { codec, quality, crf, preset }: Pick<RenderOptions, "codec" | "quality" | "crf" | "preset">,
  pixels: number,
): string[] {
  const draft = quality === "draft";
  if (codec === "av1") {
    // Limit parallelism inside each worker. FFmpeg treats -crf 0 as unset
    // on some builds, so give the rate factor directly to SVT.
    return [
      "-c:v",
      "libsvtav1",
      "-pix_fmt",
      "yuv420p10le",
      "-preset",
      preset ?? (draft ? "10" : "7"),
      "-svtav1-params",
      `lp=1:crf=${crf ?? (draft ? 40 : 32)}`,
    ];
  }
  return [
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-threads",
    String(encoderThreads(pixels)),
    "-preset",
    preset ?? (draft ? "ultrafast" : "medium"),
    "-crf",
    String(crf ?? (draft ? 28 : 18)),
  ];
}

/** `chunk`: the output frames `[first, end)` one worker encodes. */
export type Segment = { chunk: Window; path: string };

/** The clip named `name`; throws, listing the names there are, when none is. */
export function clipNamed(clips: ClipInfo[], name: string): ClipInfo {
  const clip = clips.find((one) => one.name === name);
  if (clip !== undefined) return clip;
  const names = clips.flatMap((one) => (one.name === undefined ? [] : [one.name]));
  throw new Error(
    `no clip is named "${name}"; named clips: ${names.length > 0 ? names.join(", ") : "none"}`,
  );
}

/**
 * The video's frames to render: all of them, those of the clip named
 * `scene` (its window cut by its ancestors' and the video's), and of those
 * the inclusive `range`, counted from the first (negative: from the end). Throws when the scene does
 * not exist or the range lies outside it.
 */
export function frameSpan(
  info: Pick<VideoInfo, "frames" | "clips">,
  range?: [number, number],
  scene?: string,
): Window {
  let span = { first: 0, end: info.frames };
  if (scene !== undefined) {
    const clip = clipNamed(info.clips, scene);
    span = { first: clip.start, end: clip.start + clip.frames };
    for (let id = clip.parentId; id !== null;) {
      const parent = info.clips.find((one) => one.id === id)!;
      span = {
        first: Math.max(span.first, parent.start),
        end: Math.min(span.end, parent.start + parent.frames),
      };
      id = parent.parentId;
    }
    span = { first: span.first, end: Math.min(span.end, info.frames) };
    if (span.end <= span.first) throw new Error(`clip "${scene}" never shows`);
  }
  if (range === undefined) return span;
  const [from, to] = rangeFromEnd(
    range,
    span.end - span.first,
    scene === undefined ? "" : ` of "${scene}"`,
  );
  return { first: span.first + from, end: span.first + to + 1 };
}

/** `findings` with their frames counted from `offset`: a scene's first frame, for `--scene`. */
export function shift(findings: Finding[], offset: number): Finding[] {
  return findings.map((finding) =>
    finding.frames === undefined || offset === 0
      ? finding
      : { ...finding, frames: [finding.frames[0] - offset, finding.frames[1] - offset] },
  );
}

/** Splits a span into at most `count` contiguous chunks of near-equal length. */
export function chunks(span: Window, count: number): Window[] {
  const length = span.end - span.first;
  const parts = Math.min(count, length);
  return Array.from({ length: parts }, (_, i) => ({
    first: span.first + Math.floor((i * length) / parts),
    end: span.first + Math.floor(((i + 1) * length) / parts),
  }));
}

/**
 * Renders the project's video to an MP4 or MKV. Each worker captures one
 * contiguous chunk into its own segment; the segments are joined by stream
 * copy, which is exact because every segment starts with a fresh encoder and
 * so a keyframe.
 */
export async function renderVideo(root: string, options: RenderOptions): Promise<RenderResult> {
  const capture = captureScale(options);
  const draft = options.quality === "draft";
  const output = resolve(options.output);
  const work = await makeTempDir("reel-render-");
  // A short range needs no more browsers than frames. A range counted from
  // both ends has its length only once the video is known: one browser
  // boots, and the pool grows to the range.
  const workers =
    options.range === undefined
      ? options.workers
      : Math.min(options.workers, rangeLength(options.range) ?? 1);
  let offset = 0;
  try {
    // Every output frame shows the video at its own time: frame `index / rate`
    // seconds in, so a rate other than the video's fps samples between frames.
    const samples = (info: VideoInfo): Samples => {
      const span = frameSpan(info, options.range, options.scene);
      return {
        ...span,
        grid: { origin: span.first, fps: info.fps, rate: options.fps ?? info.fps },
      };
    };
    const captures = (info: VideoInfo) => [samples(info)];
    const pooled = { workers, draft, scale: capture, video: options.video, captures };
    return await withPool(root, pooled, async (pool) => {
      const { fps } = pool.info;
      const width = Math.round(pool.info.width * options.scale);
      const height = Math.round(pool.info.height * options.scale);
      const rate = options.fps ?? fps;
      const span = samples(pool.info);
      // Finding frames count from the scene's first frame, not the range's.
      if (options.scene !== undefined)
        offset = frameSpan(pool.info, undefined, options.scene).first;
      const frames = sampleIndices(span).to;
      // Files are checked, and levelled tracks measured, while frames are
      // captured. The sound covers the video's frames, whatever rate their
      // pictures are sampled at.
      const whole = { first: 0, end: pool.info.frames };
      const mix = readyTracks(root, audioTracks(pool.info, span, pool.sources)).then(
        async ({ ready, findings }) => {
          const levels = await trackLevels(ready, audioTracks(pool.info, whole, pool.sources));
          return { plan: planMix(ready, (span.end - span.first) / fps, 1, levels), findings };
        },
      );
      mix.catch(() => {});
      const encoding: Encoding = {
        format: CAPTURE_FORMAT[options.quality],
        fps: rate,
        frameAt: (index) => sampleAt(span, index),
        ...(draft || capture === options.scale ? {} : { downscale: { width, height } }),
        // A draft's output is half the video's width and height.
        encoderArgs: encoderArgs(options, draft ? (width * height) / 4 : width * height),
      };
      const segments = chunks(
        { first: 0, end: frames },
        Math.min(options.workers, options.range === undefined ? frames : span.end - span.first),
      ).map((chunk, index) => ({ chunk, path: join(work, `segment-${index}.mp4`) }));
      pool.grow(segments.length);
      let done = 0;
      options.progress?.(done, frames);
      await pool.map(segments, (session, segment, signal) =>
        encodeChunk(session, segment, encoding, signal, () => options.progress?.(++done, frames)),
      );
      const { plan, findings } = await mix;
      await mkdir(dirname(output), { recursive: true });
      await concatSegments(segments, rate, output, plan);
      return {
        path: output,
        quality: options.quality,
        fps: rate,
        frames,
        seconds: frames / rate,
        findings: shift([...pool.findings(), ...findings], offset),
      };
    });
  } catch (error) {
    // With --scene, frame numbers are the clip's own.
    if (error instanceof FindingsError) throw new FindingsError(shift(error.findings, offset));
    throw error;
  } finally {
    await removeTempDir(work);
  }
}

export async function encodeChunk(
  session: Session,
  segment: Segment,
  encoding: Encoding,
  poolSignal: AbortSignal,
  encoded: () => void,
): Promise<void> {
  const ffmpeg = startFfmpeg([
    "-f",
    "image2pipe",
    "-framerate",
    String(encoding.fps),
    "-c:v",
    encoding.format === "png" ? "png" : "mjpeg",
    "-i",
    "pipe:0",
    // yuv420p needs even dimensions of at least 2: pad a 1-pixel side, then
    // crop an odd row or column away; the last scale converts colour.
    "-vf",
    toRgb(encoding) +
      "pad=max(iw\\,2):max(ih\\,2),crop=trunc(iw/2)*2:trunc(ih/2)*2:0:0,scale=out_color_matrix=bt709:out_range=tv",
    ...encoding.encoderArgs,
    "-colorspace",
    "bt709",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
    "-color_range",
    "tv",
    "-r",
    String(encoding.fps),
    "-an",
    segment.path,
  ]);
  // Stops the chunk when another worker fails or this FFmpeg dies.
  const signal = AbortSignal.any([poolSignal, ffmpeg.signal]);
  try {
    for (let index = segment.chunk.first; index < segment.chunk.end; index++) {
      signal.throwIfAborted();
      const image = await session.capture(encoding.frameAt(index), signal, {
        format: encoding.format,
      });
      await ffmpeg.write(image, signal);
      encoded();
    }
    await ffmpeg.finish();
  } catch (error) {
    await ffmpeg.kill();
    throw error;
  }
}

/**
 * The filter that brings a capture to the output's size in RGB. A capture
 * larger than the output is scaled to the output's size first, the only
 * resampling: bilinear kept words nearest their intended positions among
 * area, bilinear, bicubic and lanczos, at 2×, 3× and 4×. A JPEG's full-range
 * BT.601 YCbCr goes to RGB in that step, with exact rounding: FFmpeg's
 * default conversion read greys about a level dark, and YCbCr to YCbCr keeps
 * the BT.601 matrix under a BT.709 tag. Planar RGB gives the same pixels as
 * packed in a quarter less time.
 */
function toRgb({ format, downscale }: Encoding): string {
  const size = downscale === undefined ? "" : `${downscale.width}:${downscale.height}:`;
  if (format === "jpeg")
    return `scale=${size}flags=bilinear+accurate_rnd+full_chroma_int,format=gbrp,`;
  return downscale === undefined ? "" : `scale=${size}flags=bilinear,`;
}

/**
 * Joins segments by stream copy and muxes in the mixed soundtrack, if any,
 * as AAC. Each segment's duration in the list is the difference of its
 * rounded start and end times, so rounding to the concat demuxer's
 * microseconds never accumulates across segments.
 */
export async function concatSegments(
  segments: Segment[],
  fps: number,
  output: string,
  mix?: MixPlan,
): Promise<void> {
  const microseconds = (frame: number) => Math.round((frame * 1_000_000) / fps);
  const list = segments.map(
    ({ chunk, path }) =>
      `file '${path.replaceAll("'", "'\\''")}'\nduration ${microseconds(chunk.end) - microseconds(chunk.first)}us\n`,
  );
  const listPath = `${output}.segments.txt`;
  await writeFile(listPath, list.join(""));
  try {
    const ffmpeg = startFfmpeg([
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      listPath,
      ...(mix === undefined
        ? ["-c", "copy"]
        : [
            ...mix.inputs,
            "-filter_complex",
            mix.filter,
            "-map",
            "0:v",
            "-map",
            "[mix]",
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
          ]),
      ...(extname(output).toLowerCase() === ".mp4" ? ["-movflags", "+faststart"] : []),
      output,
    ]);
    await ffmpeg.finish();
  } finally {
    await rm(listPath, { force: true });
  }
}

type Ffmpeg = {
  /** Aborted with the error when FFmpeg fails to start or exits before `finish`. */
  signal: AbortSignal;
  /** Writes to stdin; resolves once FFmpeg can take more, or rejects when `signal` aborts. */
  write(data: Buffer, signal: AbortSignal): Promise<void>;
  /** Closes stdin and resolves when FFmpeg exits with code 0. */
  finish(): Promise<void>;
  /** Kills FFmpeg if it still runs and resolves once it has exited. */
  kill(): Promise<void>;
};

function startFfmpeg(args: string[]): Ffmpeg {
  const child = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", ...args], {
    stdio: ["pipe", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (data: Buffer) => (stderr += data.toString()));
  // A failed or killed FFmpeg closes its stdin; `exit` reports the failure instead.
  child.stdin.on("error", () => {});
  const failure = new AbortController();
  let finishing = false;
  const exit = new Promise<void>((resolveExit, reject) => {
    const fail = (error: Error) => {
      failure.abort(error);
      reject(error);
    };
    child.once("error", (error: NodeJS.ErrnoException) => {
      fail(error.code === "ENOENT" ? new Error("ffmpeg is not on PATH; install FFmpeg") : error);
    });
    child.once("close", (code, signal) => {
      if (code === 0 && finishing) resolveExit();
      else if (/Unknown encoder ['"](libsvtav1|libx264)['"]/.test(stderr)) {
        const av1 = stderr.includes("libsvtav1");
        fail(
          new Error(
            `Install an FFmpeg build with ${av1 ? "libsvtav1" : "libx264"} on PATH or try --codec ${av1 ? "h264" : "av1"}`,
          ),
        );
      } else fail(new Error(`ffmpeg exited with ${signal ?? `code ${code}`}: ${stderr.trim()}`));
    });
  });
  // Callers see a failure through `signal`, `write` or `finish`.
  const exited = exit.catch(() => {});
  return {
    signal: failure.signal,
    async write(data, signal) {
      if (child.stdin.write(data)) return;
      // Capture of the next frame overlaps encoding of this one; wait only when FFmpeg falls behind.
      await untilAborted(new Promise((done) => child.stdin.once("drain", done)), signal);
    },
    finish() {
      finishing = true;
      child.stdin.end();
      return exit;
    },
    async kill() {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await exited;
    },
  };
}
