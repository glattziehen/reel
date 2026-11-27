import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { withPool } from "../browser/pool.ts";
import type { Session } from "../browser/session.ts";
import type { Finding } from "../checks/findings.ts";
import { audioTracks } from "../media/clips.ts";
import { untilAborted } from "../abort.ts";
import type { ModuleRef } from "../project/config.ts";
import { firstFrameAtOrAfter, framesOf } from "../runtime/frames.ts";
import { planMix, type MixPlan } from "./audio.ts";

export type RenderOptions = {
  output: string;
  /** Seconds `[from, to)` of the module to render; the whole module when absent. */
  range?: [number, number];
  workers: number;
  /** Half resolution, preset `ultrafast`, CRF 28, unless `crf` or `preset` say otherwise. */
  draft: boolean;
  crf?: number;
  preset?: string;
};

export type RenderResult = {
  path: string;
  frames: number;
  /** Length of the encoded video. */
  seconds: number;
  findings: Finding[];
};

/** Frames `[first, end)`; frame `n` shows time `n / fps`. */
export type FrameSpan = { first: number; end: number };

type Encoding = { fps: number; crf: number; preset: string };

type Segment = { chunk: FrameSpan; path: string };

/**
 * Every frame whose time `n / fps` lies in `[0, duration)`, and at least frame
 * 0; with `range`, only those whose time also lies in `[from, to)`.
 */
export function frameSpan(duration: number, fps: number, range?: [number, number]): FrameSpan {
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error(
      `the module's duration must be a finite number of seconds > 0, got ${duration}`,
    );
  }
  if (range === undefined) return { first: 0, end: framesOf(duration, fps) };
  const [from, to] = range;
  // Only frames before `to` matter, so a huge duration needs no huge arithmetic.
  const span = {
    first: firstFrameAtOrAfter(from, fps),
    end: Math.max(1, firstFrameAtOrAfter(Math.min(to, duration), fps)),
  };
  if (span.end <= span.first) {
    throw new Error(
      `--range ${from},${to} holds no frames of a ${duration} s module at ${fps} fps`,
    );
  }
  return span;
}

/** Splits a span into at most `count` contiguous chunks of near-equal length. */
export function chunks(span: FrameSpan, count: number): FrameSpan[] {
  const length = span.end - span.first;
  const parts = Math.min(count, length);
  return Array.from({ length: parts }, (_, i) => ({
    first: span.first + Math.floor((i * length) / parts),
    end: span.first + Math.floor(((i + 1) * length) / parts),
  }));
}

/**
 * Renders the module to an H.264 MP4. Each worker captures one contiguous
 * chunk into its own segment; the segments are joined by stream copy, which is
 * exact because every segment starts with a fresh encoder and so a keyframe.
 */
export async function renderVideo(ref: ModuleRef, options: RenderOptions): Promise<RenderResult> {
  const scale = options.draft ? 0.5 : 1;
  const output = resolve(options.output);
  const work = await mkdtemp(join(tmpdir(), "reel-render-"));
  try {
    const poolOptions = {
      workers: options.workers,
      scale,
      ...(options.range === undefined ? {} : { range: options.range }),
    };
    return await withPool(ref, poolOptions, async (pool) => {
      const span = frameSpan(pool.duration, pool.fps, options.range);
      const frames = span.end - span.first;
      // Files are checked while frames are captured.
      const mix = planMix(
        ref.projectRoot,
        audioTracks(pool.media, pool.modules, pool.fps, options.range),
        frames / pool.fps,
        1,
      );
      mix.catch(() => {});
      const encoding: Encoding = {
        fps: pool.fps,
        crf: options.crf ?? (options.draft ? 28 : 18),
        preset: options.preset ?? (options.draft ? "ultrafast" : "medium"),
      };
      const segments = chunks(span, pool.size).map((chunk, index) => ({
        chunk,
        path: join(work, `segment-${index}.mp4`),
      }));
      await pool.map(segments, (session, segment, signal) =>
        encodeChunk(session, segment, encoding, signal),
      );
      const { plan, findings } = await mix;
      await mkdir(dirname(output), { recursive: true });
      await concatSegments(segments, pool.fps, output, plan);
      return {
        path: output,
        frames,
        seconds: frames / pool.fps,
        findings: [...pool.findings(), ...findings],
      };
    });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

async function encodeChunk(
  session: Session,
  segment: Segment,
  encoding: Encoding,
  poolSignal: AbortSignal,
): Promise<void> {
  const ffmpeg = startFfmpeg([
    "-f",
    "image2pipe",
    "-framerate",
    String(encoding.fps),
    "-c:v",
    "png",
    "-i",
    "pipe:0",
    // yuv420p needs even dimensions of at least 2: pad a 1-pixel side, then
    // crop an odd row or column away.
    "-vf",
    "pad=max(iw\\,2):max(ih\\,2),crop=trunc(iw/2)*2:trunc(ih/2)*2:0:0,scale=out_color_matrix=bt709:out_range=tv",
    "-c:v",
    "libx264",
    "-preset",
    encoding.preset,
    "-crf",
    String(encoding.crf),
    "-pix_fmt",
    "yuv420p",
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
    for (let frame = segment.chunk.first; frame < segment.chunk.end; frame++) {
      signal.throwIfAborted();
      const image = await session.capture(frame / encoding.fps, signal);
      await ffmpeg.write(image, signal);
    }
    await ffmpeg.finish();
  } catch (error) {
    await ffmpeg.kill();
    throw error;
  }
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
      "-movflags",
      "+faststart",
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
      else fail(new Error(`ffmpeg exited with ${signal ?? `code ${code}`}: ${stderr.trim()}`));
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
