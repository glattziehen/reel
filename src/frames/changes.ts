// Where a source file's picture changes: typing, a panel appearing, a cut.
// One FFmpeg pass decodes every frame small and grey; Node compares each
// with the one before. See plan: Agent surface: Eyes, Footage.
import { spawn } from "node:child_process";
import type { Rect } from "../checks/findings.ts";
import type { Probe } from "../media/video.ts";

/** A stretch in which the picture changes: seconds of the file, and where. */
export type Change = {
  /** Time of its first changed frame. */
  t0: number;
  /** Time of the frame after its last changed one: from here the picture is still. */
  t1: number;
  /** Bounds of every pixel that changed, in the source's pixels. */
  box: Rect;
};

/** Width the file is decoded at: enough for a typed character, cheap for an hour. */
const WIDTH = 480;
/** Grey levels a pixel must move by to count as changed: above compression noise. */
const LEVEL = 16;
/** Changed frames closer than this, in seconds, are one change: keystrokes merge. */
const MERGE = 0.25;
/** A change shorter than this, in seconds, over less than `SPECK` of the frame is dropped: a blinking caret. */
const BLIP = 0.1;
const SPECK = 0.001;

type Box = { x0: number; y0: number; x1: number; y1: number };

/** The changes of the video file at `file`, whose frame times `probe` holds. */
export async function findChanges(file: string, probe: Probe): Promise<Change[]> {
  const width = Math.min(WIDTH, probe.width);
  const height = Math.max(1, Math.round((width * probe.height) / probe.width));
  const size = width * height;
  const changed: { index: number; box: Box }[] = [];
  let previous: Buffer | undefined;
  let index = 0;
  await decodeFrames(file, width, height, (frame) => {
    if (previous !== undefined) {
      const box = difference(previous, frame, width);
      if (box !== undefined) changed.push({ index, box });
    }
    previous = frame;
    index++;
  });
  const scaleX = probe.width / width;
  const scaleY = probe.height / height;
  const timeOf = (i: number) => probe.pts[i] ?? probe.end;
  const changes: Change[] = [];
  let open: { first: number; last: number; box: Box } | undefined;
  const close = () => {
    if (open === undefined) return;
    const { box } = open;
    const t0 = timeOf(open.first);
    const t1 = timeOf(open.last + 1);
    const area = ((box.x1 - box.x0) * (box.y1 - box.y0)) / size;
    if (t1 - t0 >= BLIP || area >= SPECK) {
      changes.push({
        t0,
        t1,
        // Each edge rounded outwards, so the box holds every changed source pixel.
        box: {
          x: Math.floor(box.x0 * scaleX),
          y: Math.floor(box.y0 * scaleY),
          w: Math.ceil(box.x1 * scaleX) - Math.floor(box.x0 * scaleX),
          h: Math.ceil(box.y1 * scaleY) - Math.floor(box.y0 * scaleY),
        },
      });
    }
    open = undefined;
  };
  for (const { index, box } of changed) {
    if (open !== undefined && timeOf(index) - timeOf(open.last) < MERGE) {
      open.last = index;
      open.box = {
        x0: Math.min(open.box.x0, box.x0),
        y0: Math.min(open.box.y0, box.y0),
        x1: Math.max(open.box.x1, box.x1),
        y1: Math.max(open.box.y1, box.y1),
      };
    } else {
      close();
      open = { first: index, last: index, box };
    }
  }
  close();
  return changes;
}

/** The bounds of the pixels that differ by more than `LEVEL`, end exclusive; `undefined` when none do. */
function difference(a: Buffer, b: Buffer, width: number): Box | undefined {
  let x0 = width;
  let y0 = Infinity;
  let x1 = -1;
  let y1 = -1;
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i]! - b[i]!) <= LEVEL) continue;
    const x = i % width;
    const y = (i - x) / width;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    y1 = y;
  }
  return x1 < 0 ? undefined : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

/** Decodes every frame of `file`, in presentation order, as `width` × `height` grey bytes. */
function decodeFrames(
  file: string,
  width: number,
  height: number,
  frame: (pixels: Buffer) => void,
): Promise<void> {
  const size = width * height;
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
        "0:v:0",
        // One output frame per source frame, as extraction counts them.
        "-fps_mode",
        "passthrough",
        "-vf",
        `scale=${width}:${height}:flags=area,format=gray`,
        "-f",
        "rawvideo",
        "-",
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let pending: Buffer = Buffer.alloc(0);
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk]);
      let offset = 0;
      while (pending.length - offset >= size) {
        frame(pending.subarray(offset, offset + size));
        offset += size;
      }
      // Copied: the next chunk may reuse the buffer the rest lives in.
      pending = Buffer.from(pending.subarray(offset));
    });
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.once("error", (error: NodeJS.ErrnoException) =>
      reject(error.code === "ENOENT" ? new Error("ffmpeg is not on PATH; install FFmpeg") : error),
    );
    child.once("close", (code, signal) => {
      if (code === 0) resolve();
      else
        reject(
          new Error(
            stderr.trim().split("\n").at(-1) || `ffmpeg exited with ${signal ?? `code ${code}`}`,
          ),
        );
    });
  });
}
