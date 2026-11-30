import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";

/**
 * Runs FFmpeg on the first audio stream of `file` and returns its stdout.
 * A missing file, a missing FFmpeg and an undecodable file each get their
 * own message, since the agent fixes each differently.
 */
export async function ffmpegAudio(file: string, output: string[]): Promise<Buffer> {
  const info = await stat(file).catch(() => undefined);
  if (info === undefined || !info.isFile()) throw new Error(`no such file: ${file}`);
  return new Promise((resolve, reject) => {
    const child = spawn(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostdin",
        "-i",
        file,
        "-map",
        "0:a:0",
        "-vn",
        // The clock the render's mix uses: from the container's start, so a
        // sound that starts late, or has gaps in its timestamps, gets silence
        // there, and a time here is the time it plays in the render.
        "-af",
        "aresample=async=1:min_hard_comp=0.001:first_pts=0",
        ...output,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    const chunks: Buffer[] = [];
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.once("error", (error: NodeJS.ErrnoException) =>
      reject(error.code === "ENOENT" ? new Error("ffmpeg is not on PATH; install FFmpeg") : error),
    );
    child.once("close", (code) => {
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error(`cannot decode audio from ${file}: ${stderr.trim()}`));
    });
  });
}

/** The first audio stream of `file` as mono float samples at `rate` Hz. */
export async function decodeMono(file: string, rate: number): Promise<Float32Array> {
  const bytes = await ffmpegAudio(file, ["-ac", "1", "-ar", String(rate), "-f", "f32le", "-"]);
  // Copy into a fresh buffer: the concatenated bytes may not be 4-byte aligned.
  const samples = new Float32Array(bytes.length >> 2);
  new Uint8Array(samples.buffer).set(bytes.subarray(0, samples.length * 4));
  return samples;
}
