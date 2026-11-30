import { describe, expect, test } from "vitest";
import { join } from "node:path";
import { fixtureProject, pixel, probe, project, reelIn, videoFrame, withWorkers } from "./reel.ts";

describe("reel render", () => {
  test("renders two clips with a transition at the derived length", async () => {
    const root = await fixtureProject("two-clips");

    const run = await reelIn(root, "render", ...withWorkers(["--json"]));

    expect(run.code, run.stdout + run.stderr).toBe(0);
    // 30 + 40 frames, of which the second clip's fade(10) shares 10.
    expect(JSON.parse(run.stdout)).toEqual({
      path: join(root, "render.mp4"),
      quality: "full",
      frames: 60,
      seconds: 6,
      findings: [],
    });
    expect(await probe(join(root, "render.mp4"))).toEqual({
      frames: 60,
      width: 320,
      height: 180,
      fps: "10/1",
    });
  });

  test("shows the incoming clip fading in over the outgoing one", async () => {
    const root = await fixtureProject("two-clips");
    await reelIn(root, "render", ...withWorkers([]));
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

  test("a draft of an odd-sized video lays out as the full render does", async () => {
    const root = await fixtureProject("odd-size");

    const run = await reelIn(root, "render", ...withWorkers(["--draft", "--json"]));

    expect(run.code, run.stdout + run.stderr).toBe(0);
    const [red, green] = await pixel(await videoFrame(join(root, "render.mp4"), 0), 40, 40);
    expect(green).toBeGreaterThan(200);
    expect(red).toBeLessThan(60);
  });

  test("a supersampled render has the video's size and differs from the 1× render", async () => {
    const root = await fixtureProject("moving-text");
    const render = (...args: string[]) =>
      reelIn(root, "render", ...withWorkers(["--scene", "zoom", "--range", "30-31", ...args]));

    const [full, supersampled] = await Promise.all([
      render("-o", "full.mp4"),
      render("--supersample", "-o", "super.mp4", "--json"),
    ]);

    expect(full.code, full.stdout + full.stderr).toBe(0);
    expect(supersampled.code, supersampled.stdout + supersampled.stderr).toBe(0);
    expect(JSON.parse(supersampled.stdout)).toMatchObject({
      quality: "supersample",
      frames: 2,
      findings: [],
    });
    expect(await probe(join(root, "super.mp4"))).toEqual({
      frames: 2,
      width: 1920,
      height: 1080,
      fps: "30/1",
    });
    const [a, b] = await Promise.all([
      videoFrame(join(root, "full.mp4"), 0),
      videoFrame(join(root, "super.mp4"), 0),
    ]);
    expect(a.equals(b)).toBe(false);
  });

  test("a supersampled odd-sized video loses its odd row, as the 1× render does", async () => {
    const root = await fixtureProject("odd-size");

    const run = await reelIn(root, "render", ...withWorkers(["--supersample", "--json"]));

    expect(run.code, run.stdout + run.stderr).toBe(0);
    expect(await probe(join(root, "render.mp4"))).toMatchObject({ width: 322, height: 180 });
    const [red, green] = await pixel(await videoFrame(join(root, "render.mp4"), 0), 40, 40);
    expect(green).toBeGreaterThan(200);
    expect(red).toBeLessThan(60);
  });

  test("fails with exit 2 on --draft with --supersample", async () => {
    const root = await fixtureProject("two-clips");

    const run = await reelIn(root, "render", "--draft", "--supersample", "--json");

    expect(run.code).toBe(2);
    expect(JSON.parse(run.stdout)).toEqual({
      error: "--draft and --supersample cannot be combined",
    });
  });

  test("renders an inclusive range of a scene's own frames", async () => {
    const root = await fixtureProject("two-clips");

    const run = await reelIn(
      root,
      "render",
      ...withWorkers(["--scene", "chart", "--range", "5-14", "-o", "part.mp4", "--json"]),
    );

    expect(run.code, run.stdout + run.stderr).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({ frames: 10, seconds: 1 });
    expect((await probe(join(root, "part.mp4"))).frames).toBe(10);
  });

  test("fails with exit 2 on an unknown scene, naming the clips there are", async () => {
    const root = await fixtureProject("two-clips");

    const run = await reelIn(root, "render", ...withWorkers(["--scene", "outro", "--json"]));

    expect(run.code).toBe(2);
    expect(JSON.parse(run.stdout)).toEqual({
      error: 'no clip is named "outro"; named clips: intro, chart',
    });
  });

  test("fails with exit 2 outside a project", async () => {
    const root = await project({ "package.json": "{}" });

    const run = await reelIn(root, "render", "--json");

    expect(run.code).toBe(2);
    expect(JSON.parse(run.stdout).error).toContain("no package.json that depends on reel");
  });
});
