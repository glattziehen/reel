import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { withPool } from "../browser/pool.ts";
import type { Session } from "../browser/session.ts";
import type { Finding } from "../checks/findings.ts";
import type { ModuleRef } from "../project/config.ts";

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

type Encoding = { fps: number; crf: number; preset: string; width: number; height: number };

/**
 * Every frame whose time `n / fps` lies in `[0, duration)`, and at least frame
 * 0; with `range`, only those whose time also lies in `[from, to)`.
 */
export function frameSpan(duration: number, fps: number, range?: [number, number]): FrameSpan {
  const total = Math.max(1, firstFrameAtOrAfter(duration, fps));
  if (range === undefined) return { first: 0, end: total };
  const [from, to] = range;
  const span = {
    first: firstFrameAtOrAfter(from, fps),
    end: Math.min(total, firstFrameAtOrAfter(to, fps)),
  };
  if (span.end <= span.first) {
    throw new Error(
      `--range ${from},${to} holds no frames of a ${duration} s module at ${fps} fps`,
    );
  }
  return span;
}

/**
 * The smallest frame `n` with `n / fps >= t`. Multiplication only estimates
 * it; comparing the same `n / fps` the capture uses decides it exactly.
 */
function firstFrameAtOrAfter(t: number, fps: number): number {
  let frame = Math.max(0, Math.floor(t * fps));
  while (frame / fps < t) frame++;
  while (frame > 0 && (frame - 1) / fps >= t) frame--;
  return frame;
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
    return await withPool(ref, { workers: options.workers, scale }, async (pool) => {
      const span = frameSpan(pool.duration, pool.fps, options.range);
      const encoding: Encoding = {
        fps: pool.fps,
        crf: options.crf ?? (options.draft ? 28 : 18),
        preset: options.preset ?? (options.draft ? "ultrafast" : "medium"),
        width: Math.round(ref.config.width * scale),
        height: Math.round(ref.config.height * scale),
      };
      const segments = chunks(span, pool.size).map((chunk, index) => ({
        chunk,
        path: join(work, `segment-${index}.mp4`),
      }));
      await pool.map(segments, (session, segment, signal) =>
        encodeChunk(session, segment.chunk, encoding, segment.path, signal),
      );
      await mkdir(dirname(output), { recursive: true });
      await concat(segments, pool.fps, join(work, "segments.txt"), output);
      const frames = span.end - span.first;
      return { path: output, frames, seconds: frames / pool.fps, findings: pool.findings() };
    });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

async function encodeChunk(
  session: Session,
  chunk: FrameSpan,
  encoding: Encoding,
  path: string,
  signal: AbortSignal,
): Promise<void> {
  // yuv420p needs even dimensions; crop the odd row or column away.
  const even = {
    width: encoding.width - (encoding.width % 2),
    height: encoding.height - (encoding.height % 2),
  };
  const ffmpeg = startFfmpeg([
    "-f",
    "image2pipe",
    "-framerate",
    String(encoding.fps),
    "-c:v",
    "png",
    "-i",
    "pipe:0",
    "-vf",
    `crop=${even.width}:${even.height}:0:0,scale=out_color_matrix=bt709:out_range=tv`,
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
    path,
  ]);
  try {
    for (let frame = chunk.first; frame < chunk.end; frame++) {
      signal.throwIfAborted();
      // Racing with FFmpeg's exit stops the loop as soon as FFmpeg fails.
      const image = await Promise.race([session.capture(frame / encoding.fps), ffmpeg.failed]);
      await ffmpeg.write(image);
    }
    await ffmpeg.finish();
  } catch (error) {
    await ffmpeg.kill();
    throw error;
  }
}

async function concat(
  segments: { chunk: FrameSpan; path: string }[],
  fps: number,
  listPath: string,
  output: string,
): Promise<void> {
  // Without explicit durations the demuxer derives each segment's length from
  // its packets, which x264's B-frame delay shortens, and later frames land early.
  const list = segments.map(
    ({ chunk, path }) =>
      `file '${path.replaceAll("'", "'\\''")}'\nduration ${(chunk.end - chunk.first) / fps}\n`,
  );
  await writeFile(listPath, list.join(""));
  const ffmpeg = startFfmpeg([
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    listPath,
    "-c",
    "copy",
    "-movflags",
    "+faststart",
    output,
  ]);
  await ffmpeg.finish();
}

type Ffmpeg = {
  /** Writes to FFmpeg's stdin; resolves once FFmpeg can take more, rejects if it fails. */
  write(data: Buffer): Promise<void>;
  /** Closes stdin and resolves when FFmpeg exits with code 0. */
  finish(): Promise<void>;
  /** Kills FFmpeg and resolves once it has exited. */
  kill(): Promise<void>;
  /** Rejects when FFmpeg fails to start or exits early; never resolves. */
  failed: Promise<never>;
};

function startFfmpeg(args: string[]): Ffmpeg {
  const child = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", ...args], {
    stdio: ["pipe", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (data: Buffer) => (stderr += data.toString()));
  // A failed or killed FFmpeg closes its stdin; `exit` reports the failure instead.
  child.stdin.on("error", () => {});
  let finishing = false;
  const exit = new Promise<void>((resolveExit, reject) => {
    child.once("error", (error: NodeJS.ErrnoException) => {
      reject(error.code === "ENOENT" ? new Error("ffmpeg is not on PATH; install FFmpeg") : error);
    });
    child.once("close", (code, signal) => {
      if (code === 0 && finishing) resolveExit();
      else reject(new Error(`ffmpeg exited with ${signal ?? `code ${code}`}: ${stderr.trim()}`));
    });
  });
  const failed = exit.then(() => new Promise<never>(() => {}));
  // Observed through `failed`, `write` and `finish`; this keeps an unawaited failure from crashing Node.
  failed.catch(() => {});
  const exited = exit.catch(() => {});
  return {
    async write(data) {
      if (child.stdin.write(data)) return;
      // Capture of the next frame overlaps encoding of this one; wait only when FFmpeg falls behind.
      await Promise.race([new Promise((done) => child.stdin.once("drain", done)), failed]);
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
    failed,
  };
}
