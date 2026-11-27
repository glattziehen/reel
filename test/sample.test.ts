import { describe, expect, test } from "vitest";
import { sampleTimes } from "../src/checks/sample.ts";
import type { ModuleInfo } from "../src/runtime/index.ts";

const mount = (id: string, parentId: string | null, start: number, end: number): ModuleInfo => ({
  id,
  parentId,
  path: id,
  start,
  end,
  duration: end - start,
  overlap: 0,
});

describe("sampleTimes", () => {
  test("samples 4 per second plus each module's first, middle and last frame, all on frames", () => {
    // 30 fps: 0.25 s is frame 7.5, so the frame on screen then, 7 (0.2333 s), is sampled.
    const modules = [mount("", null, 0, 2), mount("a", "", 0, 1.1), mount("b", "", 1.1, 2)];

    const times = sampleTimes(2, 30, modules);

    expect(times.map((t) => Math.round(t * 30))).toEqual([
      0, 7, 15, 16, 22, 30, 32, 33, 37, 45, 46, 52, 59,
    ]);
    expect(
      times.every((t) => Number.isInteger(Math.round(t * 30)) && t === Math.round(t * 30) / 30),
    ).toBe(true);
  });

  test("leaves out frames a parent cuts off", () => {
    // The child runs to 3 s, but its parent ends at 1 s.
    const modules = [mount("", null, 0, 1), mount("a", "", 0.5, 3)];

    const times = sampleTimes(1, 10, modules, { samples: 1 });

    expect(times).toEqual([0, 0.5, 0.7, 0.9]);
  });

  test("--samples changes the rate", () => {
    expect(sampleTimes(1, 10, [mount("", null, 0, 1)], { samples: 10 })).toHaveLength(10);
  });

  test("--at gives exactly those times, at the frame on screen", () => {
    expect(sampleTimes(3, 10, [mount("", null, 0, 3)], { at: [2.05, 0.3, 0.3] })).toEqual([0.3, 2]);
    expect(() => sampleTimes(3, 10, [mount("", null, 0, 3)], { at: [3] })).toThrow(/outside/);
  });

  test("--range keeps times in [from, to) and adds the first frame in it", () => {
    expect(sampleTimes(3, 10, [mount("", null, 0, 3)], { range: [1.1, 2] })).toEqual([
      1.1, 1.2, 1.5, 1.7,
    ]);
    expect(() => sampleTimes(1, 10, [mount("", null, 0, 1)], { range: [5, 6] })).toThrow(
      /no frames/,
    );
  });
});
