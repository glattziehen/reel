import { execFile } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { decodeMono } from "../src/audio/decode.ts";
import { withPool } from "../src/browser/pool.ts";
import type { VideoInfo } from "../src/browser/session.ts";
import type { Finding } from "../src/checks/findings.ts";
import { chunks } from "../src/render/encode.ts";
import { clickTrack, writeWav } from "./audio.ts";
import { reelIn, withWorkers } from "./reel.ts";

const run = promisify(execFile);

export const WHITE: [number, number, number] = [255, 255, 255];

/** RGB of source frame `n` in `colourVideo`: distinct for neighbouring frames. */
export const frameColour = (n: number): [number, number, number] => [
  (n * 37 + 20) % 256,
  (n * 91 + 60) % 256,
  (n * 53 + 100) % 256,
];

/**
 * Writes an H.264 MP4 whose frame `n` is filled with `frameColour(n)`.
 * `pts` is an FFmpeg `setpts` expression in seconds of `N` (variable frame
 * rate when it is not linear); `startTime` shifts every timestamp, as
 * containers with a non-zero first timestamp do. A 1 kHz click at each of
 * `clicks` (seconds of the sound) gives it sound, in PCM, so use a `.mov`;
 * `audioDelay` starts the sound that much after the container's start.
 * `codec: "vp9"` writes VP9, for a `.webm`; `"mpeg4"` MPEG-4 Part 2 with
 * B-frames, for an `.avi`.
 */
export async function colourVideo(
  path: string,
  options: {
    frames: number;
    size: string;
    pts: string;
    startTime?: number;
    clicks?: number[];
    audioDelay?: number;
    codec?: "h264" | "vp9" | "mpeg4";
  },
): Promise<void> {
  const [r, g, b] = ["(N*37+20)", "(N*91+60)", "(N*53+100)"];
  const video = `color=black:s=${options.size}:r=1000,trim=end_frame=${options.frames},geq=r='mod(${r},256)':g='mod(${g},256)':b='mod(${b},256)',setpts='(${options.pts})/TB'`;
  const audio =
    options.clicks === undefined
      ? []
      : [
          ...(options.audioDelay === undefined ? [] : ["-itsoffset", String(options.audioDelay)]),
          "-f",
          "lavfi",
          "-i",
          `aevalsrc='${options.clicks.map((t) => `0.8*sin(2*PI*1000*t)*between(t,${t},${t + 0.005})`).join("+")}':s=48000:d=4`,
        ];
  await run("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    video,
    ...audio,
    "-fps_mode",
    "passthrough",
    ...(options.codec === "vp9"
      ? ["-c:v", "libvpx-vp9", "-crf", "4", "-b:v", "0"]
      : options.codec === "mpeg4"
        ? ["-c:v", "mpeg4", "-q:v", "1", "-bf", "2"]
        : ["-c:v", "libx264", "-qp", "0", "-bf", "2"]),
    "-pix_fmt",
    "yuv420p",
    ...(options.clicks === undefined
      ? []
      : ["-map", "0:v", "-map", "1:a", "-c:a", "pcm_s16le", "-shortest"]),
    ...(options.startTime === undefined ? [] : ["-output_ts_offset", String(options.startTime)]),
    path,
  ]);
}

/**
 * Every frame FFmpeg decodes from `path`: its time from the container's
 * start, when it stops showing, and the RGB of pixel `(x, y)`.
 */
export async function decodedFrames(
  path: string,
  x: number,
  y: number,
): Promise<{ times: number[]; end: number; colours: [number, number, number][] }> {
  const { stdout: probe } = await run("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "format=start_time:stream=start_time,duration:frame=best_effort_timestamp_time,duration_time",
    "-of",
    "json",
    path,
  ]);
  const parsed = JSON.parse(probe) as {
    format: { start_time: string };
    streams: { start_time: string; duration: string }[];
    frames: { best_effort_timestamp_time: string; duration_time?: string }[];
  };
  const start = Number(parsed.format.start_time);
  const times = parsed.frames.map((frame) => Number(frame.best_effort_timestamp_time) - start);
  const last = parsed.frames.at(-1)!;
  // FFprobe can omit the last frame's duration on variable-rate MP4s.
  const stream = parsed.streams[0]!;
  const end =
    last.duration_time === undefined
      ? Number(stream.start_time) - start + Number(stream.duration)
      : Number(last.best_effort_timestamp_time) - start + Number(last.duration_time);
  const { stdout } = await run(
    "ffmpeg",
    [
      "-v",
      "error",
      "-i",
      path,
      "-fps_mode",
      "passthrough",
      "-vf",
      `format=rgb24,crop=1:1:${x}:${y}`,
      "-f",
      "rawvideo",
      "-",
    ],
    { encoding: "buffer" },
  );
  const colours = Array.from({ length: stdout.length / 3 }, (_, i): [number, number, number] => [
    stdout[i * 3]!,
    stdout[i * 3 + 1]!,
    stdout[i * 3 + 2]!,
  ]);
  return {
    times,
    end,
    colours,
  };
}

/** The index of the colour in `palette` closest to `rgb`, and its largest channel difference. */
export function nearest(
  rgb: [number, number, number],
  palette: [number, number, number][],
): { index: number; error: number } {
  let best = { index: -1, error: Number.POSITIVE_INFINITY };
  palette.forEach((colour, index) => {
    const error = Math.max(...colour.map((value, i) => Math.abs(value - rgb[i]!)));
    if (error < best.error) best = { index, error };
  });
  return best;
}

/** Times in seconds where the mono signal rises above `threshold` after at least 50 ms below it. */
export function onsets(samples: Float32Array, rate: number, threshold = 0.1): number[] {
  const times: number[] = [];
  let quiet = rate;
  for (let i = 0; i < samples.length; i++) {
    if (Math.abs(samples[i]!) >= threshold) {
      if (quiet >= 0.05 * rate) times.push(i / rate);
      quiet = 0;
    } else {
      quiet++;
    }
  }
  return times;
}

/** Writes a GIF of `frames` frames of distinct colours, 0.1 s each. */
export async function gif(path: string, frames: number): Promise<void> {
  await run("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    `color=red:s=8x8:r=10:d=${frames / 10},hue=h=t*360`,
    "-frames:v",
    String(frames),
    "-loop",
    "0",
    path,
  ]);
}

/**
 * A looping GIF of `width`×`height` whose frames are each one solid colour,
 * shown for its delay in hundredths of a second, exactly as written: FFmpeg
 * rounds per-frame delays to its own clock. At most four colours.
 */
export function solidGif(
  width: number,
  height: number,
  frames: { rgb: [number, number, number]; delay: number }[],
): Buffer {
  const palette = [...new Set(frames.map(({ rgb }) => rgb.join()))];
  const bytes: number[] = [];
  const u16 = (n: number) => bytes.push(n & 255, n >> 8);
  bytes.push(...Buffer.from("GIF89a"));
  u16(width);
  u16(height);
  // A global table of four colours.
  bytes.push(0xf1, 0, 0);
  for (let i = 0; i < 4; i++) bytes.push(...(palette[i]?.split(",").map(Number) ?? [0, 0, 0]));
  // NETSCAPE2.0: loop forever.
  bytes.push(0x21, 0xff, 11, ...Buffer.from("NETSCAPE2.0"), 3, 1, 0, 0, 0);
  for (const { rgb, delay } of frames) {
    bytes.push(0x21, 0xf9, 4, 0);
    u16(delay);
    bytes.push(0, 0, 0x2c);
    u16(0);
    u16(0);
    u16(width);
    u16(height);
    bytes.push(0, 2);
    // LZW of 3-bit codes, a clear code before each pixel, so the code size never grows.
    const pixel = palette.indexOf(rgb.join());
    const data: number[] = [];
    let bits = 0;
    let count = 0;
    const put = (code: number) => {
      bits |= code << count;
      count += 3;
      for (; count >= 8; count -= 8, bits >>= 8) data.push(bits & 255);
    };
    for (let i = 0; i < width * height; i++) {
      put(4);
      put(pixel);
    }
    put(5);
    if (count > 0) data.push(bits & 255);
    for (let i = 0; i < data.length; i += 255) {
      const block = data.slice(i, i + 255);
      bytes.push(block.length, ...block);
    }
    bytes.push(0);
  }
  bytes.push(0x3b);
  return Buffer.from(bytes);
}

/**
 * A looping animated image of four 8×8 frames, red, lime, blue and yellow,
 * 0.1 s each, in the format the extension names: `.apng`, `.webp` or `.avif`.
 */
export async function colourAnimation(path: string): Promise<void> {
  const codec: Record<string, string[]> = {
    apng: ["-plays", "0", "-f", "apng"],
    webp: ["-c:v", "libwebp_anim", "-lossless", "1", "-loop", "0"],
    avif: ["-c:v", "libaom-av1", "-crf", "10", "-pix_fmt", "yuv420p"],
  };
  await run("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    "color=black:s=8x8:r=10:d=0.4",
    "-vf",
    "format=rgb24,geq=r='255*(eq(N,0)+eq(N,3))':g='255*(eq(N,1)+eq(N,3))':b='255*eq(N,2)'",
    ...codec[path.split(".").pop()!]!,
    path,
  ]);
}

/** Every frame of the project's video, captured as `reel render` does, and the pool's findings. */
export async function captureAll(
  root: string,
  workers = 2,
): Promise<{ frames: Buffer[]; findings: Finding[] }> {
  const captures = (info: VideoInfo) => [{ first: 0, end: info.frames }];
  return withPool(root, { workers, scale: 1, video: "video", captures }, async (pool) => {
    const parts = await pool.map(
      chunks({ first: 0, end: pool.info.frames }, pool.size),
      async (session, chunk, signal) => {
        const images: Buffer[] = [];
        for (let frame = chunk.first; frame < chunk.end; frame++) {
          images.push(await session.capture(frame, signal));
        }
        return images;
      },
    );
    return { frames: parts.flat(), findings: pool.findings() };
  });
}

/** Captures the project's video at each frame in order, in one session. */
export async function captureSequence(root: string, frames: number[]): Promise<Buffer[]> {
  const captures = () => frames.map((frame) => ({ first: frame, end: frame + 1 }));
  const [images] = await withPool(
    root,
    { workers: 1, scale: 1, video: "video", captures },
    (pool) =>
      pool.map([frames], async (session, sequence, signal) => {
        const captured: Buffer[] = [];
        for (const frame of sequence) captured.push(await session.capture(frame, signal));
        return captured;
      }),
  );
  return images!;
}

/** Renders the project at `root` through the CLI with `--json` into `out.mp4`. */
export async function renderJson(
  root: string,
  ...args: string[]
): Promise<{ code: number; json: { findings: Finding[] } }> {
  const result = await reelIn(root, "render", "-o", "out.mp4", "--json", ...withWorkers(args));
  return { code: result.code, json: JSON.parse(result.stdout) };
}

/** Row `y` of each PNG frame as RGB bytes, decoded by one FFmpeg run. */
export async function rows(frames: Buffer[], width: number, y: number): Promise<Buffer[]> {
  const child = execFile(
    "ffmpeg",
    [
      "-v",
      "error",
      "-f",
      "image2pipe",
      "-c:v",
      "png",
      "-i",
      "-",
      "-vf",
      `crop=${width}:1:0:${y}`,
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-",
    ],
    { encoding: "buffer", maxBuffer: 1 << 30 },
  );
  const parts: Buffer[] = [];
  child.stdout!.on("data", (chunk: Buffer) => parts.push(chunk));
  child.stdin!.end(Buffer.concat(frames));
  await new Promise((done) => child.on("close", done));
  const all = Buffer.concat(parts);
  const size = width * 3;
  return Array.from({ length: all.length / size }, (_, i) =>
    all.subarray(i * size, (i + 1) * size),
  );
}

/**
 * Writes PCM sound in Matroska with a click at 0.8 s of its samples and a
 * 40 ms gap in its timestamps at 0.5 s, so the click plays at 0.84 s.
 */
export async function gappedClick(path: string): Promise<void> {
  await run("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    "aevalsrc='0.8*sin(2*PI*1000*t)*between(t,0.8,0.805)':s=48000:d=1.2",
    "-af",
    "asetpts='PTS+if(gte(T,0.5),0.04/TB,0)'",
    "-c:a",
    "pcm_s16le",
    path,
  ]);
}

/** The audio-mix fixture's sound files. */
export async function writeAudioMix(root: string): Promise<void> {
  await writeWav(join(root, "src/click.wav"), clickTrack({ bpm: 60, seconds: 0.5, offset: 0.1 }));
  await writeWav(join(root, "src/clicks.wav"), clickTrack({ bpm: 75, seconds: 1.2 }));
  await mkdir(join(root, "public"), { recursive: true });
  await gappedClick(join(root, "public/gap.mkv"));
  await colourVideo(join(root, "src/talk.mov"), {
    frames: 30,
    size: "16x16",
    pts: "N/10",
    clicks: [1],
  });
}

/** Onset times, in seconds, of the clicks in `file`'s sound. */
export const clicksIn = async (file: string) =>
  onsets(await decodeMono(file, 48_000), 48_000, 0.05);
