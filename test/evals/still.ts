// The still share of a rendered MP4: the share of frames within 2 levels
// (per pixel, in grey at 480×270) of the frame before. It measures the
// decoded video, not reel's check, so changing the check does not move it;
// the tolerance absorbs the encoder's noise on frames that did not change.
import { spawn } from "node:child_process";

const WIDTH = 480;
const HEIGHT = 270;
const TOLERANCE = 2;

export async function stillShare(mp4: string): Promise<number> {
  const size = WIDTH * HEIGHT;
  const ffmpeg = spawn(
    "ffmpeg",
    [
      "-v",
      "error",
      "-i",
      mp4,
      "-vf",
      `scale=${WIDTH}:${HEIGHT},format=gray`,
      "-f",
      "rawvideo",
      "-",
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  let previous: Buffer | undefined;
  let pending = Buffer.alloc(0);
  let frames = 0;
  let still = 0;
  for await (const chunk of ffmpeg.stdout as AsyncIterable<Buffer>) {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= size) {
      const frame = pending.subarray(0, size);
      pending = pending.subarray(size);
      if (previous !== undefined) {
        frames++;
        if (unchanged(previous, frame)) still++;
      }
      previous = Buffer.from(frame);
    }
  }
  const code = await new Promise<number | null>((done) => ffmpeg.once("close", done));
  if (code !== 0) throw new Error(`ffmpeg exited ${code} on ${mp4}`);
  return frames === 0 ? 1 : still / frames;
}

function unchanged(a: Buffer, b: Buffer): boolean {
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i]! - b[i]!) > TOLERANCE) return false;
  return true;
}
