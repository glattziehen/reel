import { beforeAll, expect, test } from "vitest";
import { join } from "node:path";
import { fixtureProject, reelIn, withWorkers, probe, pixel, videoFrame, type Run } from "./reel.ts";

let root: string;
let run: Run;

beforeAll(async () => {
  root = await fixtureProject("two-clips");
  run = await reelIn(root, "render", ...withWorkers(["--json"]));
  expect(run.code, run.stdout + run.stderr).toBe(0);
});

test("renders two clips with a transition at the derived length", async () => {
  // 30 + 40 frames, of which the second clip's fade(10) shares 10.
  expect(JSON.parse(run.stdout)).toEqual({
    path: join(root, "render.mp4"),
    quality: "full",
    fps: 10,
    frames: 60,
    seconds: 6,
    findings: [],
  });
  expect(await probe(join(root, "render.mp4"))).toEqual({
    frames: 60,
    width: 320,
    height: 180,
    fps: "10/1",
    codec: "h264",
  });
});

test("shows the incoming clip fading in over the outgoing one", async () => {
  const video = join(root, "render.mp4");

  // The intro's background, the chart's, and between them two frames into
  // the 10-frame fade, which eases out: 36% of the way there.
  const red = async (frame: number) => (await pixel(await videoFrame(video, frame), 300, 10))[0];
  const [before, middle, after] = await Promise.all([red(19), red(22), red(30)]);

  expect(before).toBeGreaterThan(230);
  expect(after).toBeLessThan(20);
  expect(middle).toBeGreaterThan(after + 80);
  expect(middle).toBeLessThan(before - 80);
});
