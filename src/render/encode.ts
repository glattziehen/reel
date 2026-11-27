import { spawn } from "node:child_process";
import { once } from "node:events";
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

/** Tolerates float error such as 0.1 * 30 = 3.0000000000000004. */
const EPSILON = 1e-6;

/** Every frame whose time lies in `[0, duration)`, or in `range` when given. */
export function frameSpan(duration: number, fps: number, range?: [number, number]): FrameSpan {
  const total = Math.ceil(duration * fps - EPSILON);
  if (range === undefined) return { first: 0, end: total };
  const [from, to] = range;
  const span = {
    first: Math.ceil(from * fps - EPSILON),
    end: Math.min(total, Math.ceil(to * fps - EPSILON)),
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
    return await withPool(ref, { workers: options.workers, scale }, async (pool) => {
      const span = frameSpan(pool.duration, pool.fps, options.range);
      const encoding: Encoding = {
        fps: pool.fps,
        crf: options.crf ?? (options.draft ? 28 : 18),
        preset: options.preset ?? (options.draft ? "ultrafast" : "medium"),
        width: Math.round(ref.config.width * scale),
        height: Math.round(ref.config.height * scale),
      };
      const segments = await pool.map(
        chunks(span, pool.size).map((chunk, index) => ({
          chunk,
          path: join(work, `segment-${index}.mp4`),
        })),
        async (session, { chunk, path }) => {
          await encodeChunk(session, chunk, encoding, path);
          return path;
        },
      );
      await mkdir(dirname(output), { recursive: true });
      await concat(segments, join(work, "segments.txt"), output);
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
      const image = await session.capture(frame / encoding.fps);
      // Capture of the next frame overlaps encoding of this one; wait only when FFmpeg falls behind.
      if (!ffmpeg.stdin.write(image)) await once(ffmpeg.stdin, "drain");
    }
    ffmpeg.stdin.end();
  } catch (error) {
    ffmpeg.kill();
    await ffmpeg.done.catch(() => {});
    throw error;
  }
  await ffmpeg.done;
}

async function concat(segments: string[], listPath: string, output: string): Promise<void> {
  await writeFile(
    listPath,
    segments.map((segment) => `file '${segment.replaceAll("'", "'\\''")}'\n`).join(""),
  );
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
  ffmpeg.stdin.end();
  await ffmpeg.done;
}

function startFfmpeg(args: string[]) {
  const child = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", ...args], {
    stdio: ["pipe", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (data: Buffer) => (stderr += data.toString()));
  // A killed FFmpeg closes its stdin; ignore the resulting EPIPE, `done` reports the failure.
  child.stdin.on("error", () => {});
  const done = new Promise<void>((resolveDone, reject) => {
    child.on("error", (error: NodeJS.ErrnoException) =>
      reject(error.code === "ENOENT" ? new Error("ffmpeg is not on PATH; install FFmpeg") : error),
    );
    child.on("close", (code) =>
      code === 0
        ? resolveDone()
        : reject(new Error(`ffmpeg exited with code ${code}: ${stderr.trim()}`)),
    );
  });
  return { stdin: child.stdin, kill: () => child.kill("SIGKILL"), done };
}
