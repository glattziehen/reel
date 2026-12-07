import { describe, expect, test } from "vitest";
import { execFile } from "node:child_process";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { chunks, concatSegments, encoderThreads, frameSpan } from "../src/render/encode.ts";
import { frameTimes } from "./reel.ts";
import { tempDir } from "./temp.ts";

describe("frameSpan", () => {
  // intro 0–29; outro 25–74 inside "body", which is cut at 60.
  const info = {
    frames: 90,
    clips: [
      { id: "0", parentId: null, name: "intro", start: 0, frames: 30, overlap: 0 },
      { id: "1", parentId: null, name: "body", start: 20, frames: 40, overlap: 0 },
      { id: "1.0", parentId: "1", name: "outro", start: 25, frames: 50, overlap: 0 },
    ],
  };

  test("holds every frame of the video", () => {
    expect(frameSpan(info)).toEqual({ first: 0, end: 90 });
  });

  test("takes a range of frames a to b inclusive", () => {
    expect(frameSpan(info, [10, 19])).toEqual({ first: 10, end: 20 });
    expect(frameSpan(info, [89, 89])).toEqual({ first: 89, end: 90 });
  });

  test("rejects a range past the last frame", () => {
    expect(() => frameSpan(info, [80, 90])).toThrow("ends after the last frame, 89");
  });

  test("holds a scene's frames, cut by its ancestors, with the range local to it", () => {
    expect(frameSpan(info, undefined, "intro")).toEqual({ first: 0, end: 30 });
    expect(frameSpan(info, undefined, "outro")).toEqual({ first: 25, end: 60 });
    expect(frameSpan(info, [0, 4], "outro")).toEqual({ first: 25, end: 30 });
    expect(() => frameSpan(info, [0, 35], "outro")).toThrow('last frame of "outro", 34');
  });

  test("names the named clips when the scene does not exist", () => {
    expect(() => frameSpan(info, undefined, "nope")).toThrow(
      'no clip is named "nope"; named clips: intro, body, outro',
    );
  });
});

describe("chunks", () => {
  test("splits a span into contiguous chunks that cover it exactly", () => {
    expect(chunks({ first: 10, end: 20 }, 3)).toEqual([
      { first: 10, end: 13 },
      { first: 13, end: 16 },
      { first: 16, end: 20 },
    ]);
  });

  test("makes no empty chunks when there are more workers than frames", () => {
    expect(chunks({ first: 0, end: 2 }, 8)).toEqual([
      { first: 0, end: 1 },
      { first: 1, end: 2 },
    ]);
  });
});

describe("encoderThreads", () => {
  test("gives x264 one thread per 1920×1080 of output, at least one", () => {
    expect(encoderThreads(960 * 540)).toBe(1);
    expect(encoderThreads(1920 * 1080)).toBe(1);
    expect(encoderThreads(2560 * 1440)).toBe(2);
    expect(encoderThreads(3840 * 2160)).toBe(4);
  });
});

describe("concatSegments", () => {
  test("keeps 120 one-frame segments exactly one frame interval apart", async () => {
    const dir = await tempDir();
    await promisify(execFile)("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc=s=64x64:r=30",
      "-frames:v",
      "120",
      "-c:v",
      "libx264",
      "-g",
      "1",
      "-pix_fmt",
      "yuv420p",
      "-f",
      "segment",
      "-segment_time",
      "0.001",
      "-reset_timestamps",
      "1",
      join(dir, "segment-%03d.mp4"),
    ]);
    const files = (await readdir(dir)).sort();
    const segments = files.map((file, frame) => ({
      chunk: { first: frame, end: frame + 1 },
      path: join(dir, file),
    }));
    const output = join(dir, "joined.mp4");

    await concatSegments(segments, 30, output);

    const { times } = await frameTimes(output);
    expect(files).toHaveLength(120);
    expect(times.map((time) => Math.round(time * 30 * 1e6) / 1e6)).toEqual(
      Array.from({ length: 120 }, (_, frame) => frame),
    );
  });
});
