import { expect, test } from "vitest";
import { scopeOf, Timeline } from "../src/frames/pick.ts";

test("plans a sequence of two thousand named clips in well under a second", () => {
  const info = {
    fps: 30,
    frames: 60_000,
    clips: Array.from({ length: 2000 }, (_, i) => ({
      id: String(i),
      parentId: null,
      name: `clip-${i}`,
      start: i * 30,
      frames: 30,
      overlap: 0,
    })),
  };
  const started = performance.now();

  const timeline = new Timeline(info);
  const frames = timeline.overview(scopeOf(info));
  timeline.cuts(scopeOf(info));

  expect(frames).toHaveLength(6000);
  expect(performance.now() - started).toBeLessThan(500);
});
