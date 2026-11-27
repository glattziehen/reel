import { execFile } from "node:child_process";
import { join } from "node:path";
import { withPool, type Pool } from "../src/browser/pool.ts";
import type { Finding } from "../src/checks/findings.ts";
import { locateModule } from "../src/project/config.ts";
import { chunks, frameSpan } from "../src/render/encode.ts";
import { reel, withWorkers } from "./reel.ts";

/** Every frame of the module in `dir`, captured as `reel render` does. */
export async function captureAll(
  dir: string,
  workers = 2,
): Promise<{ frames: Buffer[]; pool: Pool }> {
  const ref = await locateModule(dir);
  return withPool(ref, { workers, scale: 1 }, async (pool) => {
    const span = frameSpan(pool.duration, pool.fps);
    const perChunk = await pool.map(chunks(span, pool.size), async (session, chunk) => {
      const images: Buffer[] = [];
      for (let frame = chunk.first; frame < chunk.end; frame++) {
        images.push(await session.capture(frame / pool.fps));
      }
      return images;
    });
    return { frames: perChunk.flat(), pool };
  });
}

/** Captures the module in `dir` at each time in order, in one session. */
export async function captureSequence(dir: string, times: number[]): Promise<Buffer[]> {
  const ref = await locateModule(dir);
  const [images] = await withPool(ref, { workers: 1, scale: 1 }, (pool) =>
    pool.map([times], async (session, sequence) => {
      const captured: Buffer[] = [];
      for (const t of sequence) captured.push(await session.capture(t));
      return captured;
    }),
  );
  return images!;
}

/** Indexes of frames in `a` that differ from the frame at the same index in `b`. */
export function mismatches(a: Buffer[], b: Buffer[]): number[] {
  return a.flatMap((frame, i) => (frame.equals(b[i]!) ? [] : [i]));
}

/** Renders `dir` through the CLI with `--json`. */
export async function renderJson(
  dir: string,
  ...args: string[]
): Promise<{ code: number; json: { findings: Finding[] } }> {
  const result = await reel(
    "render",
    dir,
    "-o",
    join(dir, "out.mp4"),
    "--json",
    ...withWorkers(args),
  );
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
  const chunks: Buffer[] = [];
  child.stdout!.on("data", (chunk: Buffer) => chunks.push(chunk));
  child.stdin!.end(Buffer.concat(frames));
  await new Promise((done) => child.on("close", done));
  const all = Buffer.concat(chunks);
  const size = width * 3;
  return Array.from({ length: all.length / size }, (_, i) =>
    all.subarray(i * size, (i + 1) * size),
  );
}
