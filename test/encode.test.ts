import { describe, expect, test } from "vitest";
import { execFile } from "node:child_process";
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { chunks, concatSegments, frameSpan } from "../src/render/encode.ts";
import { frameTimes } from "./reel.ts";

describe("frameSpan", () => {
  test("holds one frame per 1/fps while t < duration", () => {
    expect(frameSpan(3, 30)).toEqual({ first: 0, end: 90 });
    expect(frameSpan(3.01, 30)).toEqual({ first: 0, end: 91 });
  });

  test("ignores float error in duration * fps", () => {
    expect(frameSpan(0.1, 30)).toEqual({ first: 0, end: 3 });
  });

  test("limits a range to the frames whose t lies in [from, to) and inside the module", () => {
    expect(frameSpan(3, 30, [1, 2])).toEqual({ first: 30, end: 60 });
    expect(frameSpan(3, 30, [2.5, 10])).toEqual({ first: 75, end: 90 });
  });

  test("excludes a frame that lies a hair before the range start", () => {
    expect(frameSpan(3, 30, [1.00000001, 2])).toEqual({ first: 31, end: 60 });
  });

  test("excludes the frame at the range end", () => {
    expect(frameSpan(3, 30, [1, 1.9999999])).toEqual({ first: 30, end: 60 });
    expect(frameSpan(3, 30, [1, 2])).toEqual({ first: 30, end: 60 });
  });

  test("gives a scene shorter than one frame its first frame", () => {
    expect(frameSpan(1e-8, 30)).toEqual({ first: 0, end: 1 });
  });

  test("needs no arithmetic past the range end, however long the module", () => {
    expect(frameSpan(1e18, 30, [0, 1])).toEqual({ first: 0, end: 30 });
  });

  test("rejects a module with more frames than can be counted exactly", () => {
    expect(() => frameSpan(1e18, 30)).toThrow("more frames than reel can count");
  });

  test("rejects a duration that is not a finite positive number", () => {
    expect(() => frameSpan(Number.POSITIVE_INFINITY, 30)).toThrow("finite number of seconds");
    expect(() => frameSpan(Number.NaN, 30)).toThrow("finite number of seconds");
  });

  test("rejects a range past the module's end", () => {
    expect(() => frameSpan(3, 30, [4, 5])).toThrow("holds no frames");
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

describe("concatSegments", () => {
  test("keeps 120 one-frame segments exactly one frame interval apart", async () => {
    const dir = await mkdtemp(join(tmpdir(), "reel-test-"));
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
