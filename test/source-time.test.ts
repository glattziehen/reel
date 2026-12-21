import { describe, expect, test } from "vitest";
import { parseTrim, sourceFrameAt, sourceTime } from "../src/runtime/frames.ts";

describe("source frame arithmetic", () => {
  test("shows the last frame at or before the source time, nothing before the first or from the end", () => {
    const pts = [0.1, 0.2, 0.25, 0.4];
    expect(sourceFrameAt(pts, 0.5, 0.05)).toBe(-1);
    expect(sourceFrameAt(pts, 0.5, 0.1)).toBe(0);
    expect(sourceFrameAt(pts, 0.5, 0.2499999999)).toBe(2);
    expect(sourceFrameAt(pts, 0.5, 0.39)).toBe(2);
    expect(sourceFrameAt(pts, 0.5, 0.49)).toBe(3);
    expect(sourceFrameAt(pts, 0.5, 0.5)).toBe(-1);
  });

  test("plays from the clip's first frame at the fragment's start, inside the clip's window, until the fragment's end", () => {
    const window = { first: 3, end: 10 };
    const trim = { offset: 1, end: 1.5, speed: 1, hold: false };
    expect(sourceTime(2, 3, window, trim, 10)).toBeUndefined();
    expect(sourceTime(3, 3, window, trim, 10)).toBe(1);
    expect(sourceTime(5, 3, window, trim, 10)).toBeCloseTo(1.2, 12);
    expect(sourceTime(8, 3, window, trim, 10)).toBeUndefined();
    expect(sourceTime(9, 3, window, { offset: 1, speed: 1, hold: false }, 10)).toBeCloseTo(1.6, 12);
    expect(sourceTime(10, 3, window, { offset: 1, speed: 1, hold: false }, 10)).toBeUndefined();
  });
});

describe("media fragments", () => {
  test("read a start, an optional end, clock times and npt:, and nothing else", () => {
    expect(parseTrim("")).toEqual({ offset: 0 });
    expect(parseTrim("#t=4")).toEqual({ offset: 4 });
    expect(parseTrim("#t=.37")).toEqual({ offset: 0.37 });
    expect(parseTrim("#t=4,9")).toEqual({ offset: 4, end: 9 });
    expect(parseTrim("#t=,9")).toEqual({ offset: 0, end: 9 });
    expect(parseTrim("#t=npt:1:02.5")).toEqual({ offset: 62.5 });
    for (const bad of ["#t=", "#t=,", "#t=soon", "#t=9,4", "#t=1:75"]) {
      expect(parseTrim(bad), bad).toBeUndefined();
    }
  });
});
