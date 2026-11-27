import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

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
 * `codec: "vp9"` writes VP9, for a `.webm`.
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
    codec?: "h264" | "vp9";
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
    "format=start_time:frame=pts_time,duration_time",
    "-of",
    "json",
    path,
  ]);
  const parsed = JSON.parse(probe) as {
    format: { start_time: string };
    frames: { pts_time: string; duration_time: string }[];
  };
  const start = Number(parsed.format.start_time);
  const times = parsed.frames.map((frame) => Number(frame.pts_time) - start);
  const last = parsed.frames.at(-1)!;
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
  return { times, end: Number(last.pts_time) - start + Number(last.duration_time), colours };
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
