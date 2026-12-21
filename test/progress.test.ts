import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { progressLine, progressLines } from "../src/cli/progress.ts";
import { renderVideo } from "../src/render/encode.ts";
import { fixtureProject, reelIn, reelWith, withWorkers } from "./reel.ts";

describe("progressLine", () => {
  test("shows frames done, the share, the rate so far and the time left at that rate", () => {
    expect(progressLine("video", 300, 1200, 3, 120)).toBe(
      `video  ${"█".repeat(10)}${"░".repeat(30)}  300/1200 frames  25%  100 frames/s  0:09 left`,
    );
  });

  test("says finishing once every frame is captured, while the segments are joined", () => {
    expect(progressLine("video", 80, 80, 2, 120)).toMatch(
      /██  80\/80 frames {2}100% {2}40 frames\/s {2}finishing$/,
    );
  });

  test("has no rate or time left before the first frame, and shrinks the bar to fit", () => {
    const line = progressLine("video", 0, 6509, 0, 30);
    expect(line).toBe(`video  ${"░".repeat(10)}  0/6509 frames  0%`);
  });
});

describe("progressLines", () => {
  test("writes the first and the last report, and others at most every 100 ms", () => {
    let written = "";
    const lines = progressLines({ write: (text: string) => (written += text) });

    for (let done = 0; done <= 60; done++) lines.update(done, 60);

    expect(written).toBe('{"done":0,"total":60}\n{"done":60,"total":60}\n');
  });
});

describe("render progress", () => {
  test("reports 0 once the browsers boot, then every frame across workers, up to the total", async () => {
    const root = await fixtureProject("two-clips");
    const reports: [number, number][] = [];

    await renderVideo(root, {
      video: "video",
      output: join(root, "render.mp4"),
      workers: 2,
      quality: "draft",
      scale: 1,
      progress: (done, total) => reports.push([done, total]),
    });

    expect(reports).toEqual(Array.from({ length: 61 }, (_, done) => [done, 60]));
  });

  test("draws nothing when stderr is not a terminal", async () => {
    const root = await fixtureProject("two-clips");

    const run = await reelIn(root, "render", ...withWorkers([]));

    expect(run.code).toBe(0);
    expect(run.stderr).toBe("");
  });

  test("with REEL_PROGRESS=json, writes throttled {done, total} lines to stderr and keeps stdout the result", async () => {
    const root = await fixtureProject("two-clips");

    const run = await reelWith(
      { cwd: root, env: { ...process.env, REEL_PROGRESS: "json" } },
      "render",
      ...withWorkers(["--json"]),
    );

    expect(run.code).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({ frames: 60 });
    const lines = run.stderr
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(lines[0]).toEqual({ done: 0, total: 60 });
    expect(lines.at(-1)).toEqual({ done: 60, total: 60 });
  });
});
