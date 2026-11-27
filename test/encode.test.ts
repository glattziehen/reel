import { describe, expect, test } from "vitest";
import { chunks, frameSpan } from "../src/render/encode.ts";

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
