import { describe, expect, test } from "vitest";
import { withPool } from "../src/browser/pool.ts";
import type { VideoInfo } from "../src/browser/session.ts";
import { chunks } from "../src/render/encode.ts";
import { CPU_ONLY, fixtureProject, pixel, reelWith } from "./reel.ts";

const everyFrame = (info: VideoInfo) => [{ first: 0, end: info.frames }];
/** One worker's options, capturing every frame of the project's one video. */
const each = { scale: 1, video: "video", captures: everyFrame };

/** Every frame of the project's video as PNG, each worker capturing one contiguous chunk. */
async function captureAll(root: string, workers: number): Promise<Buffer[]> {
  return withPool(root, { workers, ...each }, async (pool) => {
    const parts = await pool.map(
      chunks({ first: 0, end: pool.info.frames }, pool.size),
      async (session, chunk, signal) => {
        const images: Buffer[] = [];
        for (let frame = chunk.first; frame < chunk.end; frame++) {
          images.push(await session.capture(frame, signal));
        }
        return images;
      },
    );
    return parts.flat();
  });
}

describe("capture", () => {
  test("captures byte-identical PNGs with 1 and 4 workers", async () => {
    const root = await fixtureProject("two-clips");

    const [one, four] = await Promise.all([captureAll(root, 1), captureAll(root, 4)]);

    expect(one).toHaveLength(60);
    const differing = one.flatMap((image, frame) => (image.equals(four[frame]!) ? [] : [frame]));
    expect(differing).toEqual([]);
  });

  test("a seek leaves effects run, canvases drawn and CSS animations at the clip's time", async () => {
    const root = await fixtureProject("two-clips");

    const [mover, canvas] = await withPool(root, { workers: 1, ...each }, (pool) =>
      pool.map([15, 35], (session, frame, signal) => session.capture(frame, signal)),
    );

    // The mover runs 10 px per frame from x = 0: at frame 15 it covers 150–169.
    expect(await pixel(mover!, 160, 10)).toEqual([225, 29, 72]);
    expect(await pixel(mover!, 140, 10)).not.toEqual([225, 29, 72]);
    // Frame 35 is the chart's frame 15, after its fade: the effect painted the
    // canvas background, and the first bar (hsl(0 70% 60%)) at x = 10–37.
    expect(await pixel(canvas!, 300, 5)).toEqual([11, 16, 32]);
    expect(await pixel(canvas!, 20, 165)).toEqual([224, 82, 82]);
  });

  test("a later clip paints over an earlier one's positioned, z-indexed content", async () => {
    const root = await fixtureProject("two-clips");

    const [overlap] = await withPool(root, { workers: 1, ...each }, (pool) =>
      pool.map([29], (session, frame, signal) => session.capture(frame, signal)),
    );

    // The intro's mover (red, z-index 1) is at x = 290–309 on frame 29, under
    // the chart, which is at 90% opacity there.
    const [red] = await pixel(overlap!, 300, 10);
    expect(red).toBeLessThan(60);
  });

  test("the first render sees the video's viewport", async () => {
    const root = await fixtureProject("viewport");

    const [first] = await withPool(root, { workers: 1, ...each }, (pool) =>
      pool.map([0], (session, frame, signal) => session.capture(frame, signal)),
    );

    expect(await pixel(first!, 10, 10)).toEqual([0, 255, 0]);
  });

  test("a seek waits for suspended content, at boot and when a frame first needs it", async () => {
    const root = await fixtureProject("suspense");

    const [clips, first, later] = await withPool(root, { workers: 1, ...each }, async (pool) => [
      pool.info.clips.map((clip) => clip.name),
      ...(await pool.map([0, 10], (session, frame, signal) => session.capture(frame, signal))),
    ]);

    // The clip is known only once the inner boundary has shown it.
    expect(clips).toEqual(["card"]);

    // The video suspends on a fetch before it renders <Reel>, and the title
    // takes its colour from it; the badge is a lazy import from frame 5 on.
    expect(await pixel(first as Buffer, 100, 25)).toEqual([22, 163, 74]);
    expect(await pixel(first as Buffer, 290, 150)).toEqual([255, 255, 255]);
    expect(await pixel(later as Buffer, 290, 150)).toEqual([37, 99, 235]);
  });

  test("captures WebGL at each frame's pose", async () => {
    const root = await fixtureProject("webgl");

    const [first, later] = await withPool(root, { workers: 1, ...each }, (pool) =>
      pool.map([0, 29], (session, frame, signal) => session.capture(frame, signal)),
    );

    // A square of red and blue rings on green, turned by 0.05 rad a frame.
    expect(await pixel(first!, 160, 90)).toEqual([255, 0, 0]);
    expect(await pixel(first!, 85, 25)).not.toEqual([0, 255, 0]);
    expect(await pixel(later!, 160, 90)).toEqual([255, 0, 0]);
    expect(await pixel(later!, 85, 25)).toEqual([0, 255, 0]);
  });

  test("captures WebGL above the video's size at its full resolution", async () => {
    const root = await fixtureProject("webgl");

    const [double] = await withPool(root, { workers: 1, ...each, scale: 2 }, (pool) =>
      pool.map([0], (session, frame, signal) => session.capture(frame, signal)),
    );

    // The buffer's one white pixel stays one pixel of the 640×360 capture.
    expect(await pixel(double!, 0, 359)).toEqual([255, 255, 255]);
    expect(await pixel(double!, 1, 359)).toEqual([0, 255, 0]);
    expect(await pixel(double!, 0, 358)).toEqual([0, 255, 0]);
  });

  const renderers: [string, NodeJS.ProcessEnv][] = [["on the GPU where there is one", {}]];
  // The variable that hides the GPU is Vulkan's.
  if (process.platform === "linux") renderers.push(["on the CPU", CPU_ONLY]);
  test.each(renderers)(
    "every WebGL frame is the same on each seek path, drawn %s",
    async (_, env) => {
      const root = await fixtureProject("webgl");

      const result = await reelWith(
        { cwd: root, env: { ...process.env, ...env } },
        "check",
        "--samples",
        "30",
        "--workers",
        "1",
        "--json",
      );

      expect(JSON.parse(result.stdout)).toMatchObject({ findings: [] });
      expect(result.code).toBe(0);
    },
  );
});
