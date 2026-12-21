import { expect, test } from "vitest";
import { playbackStep, SPEEDS } from "../src/viewer/player.ts";

// test/fixtures/preview at the beginning of its last four frames.
const preview = { fps: 30, frames: 80, position: 76, rate: undefined, exact: true, speed: 1 };

test("exact playback holds the final half frame for a full tick", () => {
  const player = { ...preview, rate: 60, position: 79 };
  expect(playbackStep(player, 10)).toBeUndefined();
  expect(playbackStep(player, 17)).toMatchObject({ picture: 79.5, ended: false });
  expect(playbackStep({ ...player, position: 79.5 }, 17)?.ended).toBe(true);
});

test("slow playback holds pictures and fast playback skips them", () => {
  expect(playbackStep({ ...preview, speed: 0.5 }, 40)).toBeUndefined();
  expect(playbackStep({ ...preview, speed: 0.5 }, 67)?.picture).toBe(77);
  expect(playbackStep({ ...preview, speed: 2 }, 34)?.picture).toBe(78);
});

test("the audio clock takes over without rewinding or applying speed twice", () => {
  const player = { ...preview, exact: false, position: 0, speed: 2 };
  expect(playbackStep(player, 500)?.position).toBe(30);
  player.position = 30;
  expect(playbackStep(player, 500, 0.9)).toMatchObject({ position: 30, changed: false });
  expect(playbackStep(player, 500, 1.5)).toMatchObject({ position: 45, picture: 44 });
});

test.each(SPEEDS)(
  "at %sx exact playback visits each sample once, even after slow draws",
  (speed) => {
    for (const [fps, rate] of [
      [10, 60],
      [24, 30],
      [25, 60],
      [30, 24],
      [60, 60],
    ] as const) {
      const player = { ...preview, position: 0, frames: fps * 3, fps, rate, speed };
      const count = Math.ceil((3 * rate) / Math.max(1, speed));
      for (let i = 1; i < count; i++) {
        const step = playbackStep(player, 1000)!;
        expect(step.ended).toBe(false);
        expect(step.picture).toBeCloseTo((i * fps * Math.max(1, speed)) / rate, 9);
        player.position = step.position;
      }
      expect(playbackStep(player, 1000)?.ended).toBe(true);
    }
  },
);

test.each([25, 50])("at %i fps, 30 frames at 1.5x end after exactly 20 pictures", (fps) => {
  const player = { ...preview, fps, frames: 30, speed: 1.5, position: 27 };
  expect(playbackStep(player, 100)).toMatchObject({ picture: 28.5, ended: false });
  player.position = 28.5;
  expect(playbackStep(player, 100)?.ended).toBe(true);
  expect(playbackStep({ ...player, exact: false }, 100, 30 / fps)?.ended).toBe(true);
});
