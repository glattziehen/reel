import { describe, expect, test } from "vitest";
import { captureAll, rows } from "./capture.ts";
import { project } from "./reel.ts";

const CHAPTERS = 100;
const WIDTH = 3 * CHAPTERS;

/**
 * A root that plays one module 100 times in a sequence at 30 fps. The root
 * places mount `i` as a 2-pixel white column at x = 3i on black, so the row
 * of a frame shows exactly which mounts are visible.
 */
function columns(duration: string) {
  const scenes = Array.from(
    { length: CHAPTERS },
    (_, i) => `<reel-scene src="c" style="left: ${3 * i}px; width: 2px; right: auto"></reel-scene>`,
  );
  return project({
    "reel.json": JSON.stringify({ width: WIDTH, height: 2, fps: 30, shared: [] }),
    "scene.html": `<style>:host { background: #000; }</style><reel-sequence>${scenes.join("")}</reel-sequence>`,
    "scene.js": "export default { build() {} };",
    "c/scene.html": "<style>:host { background: #fff; }</style>",
    "c/scene.js": `export default { duration: ${duration}, build() {} };`,
  });
}

/** For each frame, the mounts whose column is lit. */
async function visible(frames: Buffer[]): Promise<number[][]> {
  return (await rows(frames, WIDTH, 0)).map((row) =>
    Array.from({ length: CHAPTERS }, (_, i) => i).filter((i) => row[3 * i * 3]! > 128),
  );
}

describe("cuts land on whole frames", () => {
  test.each([
    // 0.1 + 0.2 is 0.30000000000000004: frame 9 (0.3 s) is still before its end, so it renders 10 frames.
    ["0.1 + 0.2", 10],
    // 0.3 × 100 sums to 30.00000000000005 in seconds, but to exactly 900 frames.
    ["0.3", 9],
  ])(
    "a %s s module repeated 100 times shows exactly one module on every frame",
    async (duration, each) => {
      const dir = await columns(duration);

      const { frames, pool } = await captureAll(dir, 8);

      expect(frames).toHaveLength(CHAPTERS * each);
      expect(pool.duration).toBe((CHAPTERS * each) / 30);
      const expected = frames.map((_, frame) => [Math.floor(frame / each)]);
      expect(await visible(frames)).toEqual(expected);
    },
  );
});
