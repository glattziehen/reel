import { describe, expect, test } from "vitest";
import { join } from "node:path";
import { fixtureProject, probe, reelIn, withWorkers } from "./reel.ts";

describe("reel frames --at", () => {
  test("writes one frame at full size", async () => {
    const root = await fixtureProject("two-clips");

    const run = await reelIn(root, "frames", ...withWorkers(["--at", "45", "--json"]));

    expect(run.code, run.stdout + run.stderr).toBe(0);
    const path = join(root, ".reel/frames/frame-45.png");
    expect(JSON.parse(run.stdout)).toEqual({ sheets: [path], frames: [45], findings: [] });
    expect(await probe(path)).toMatchObject({ width: 320, height: 180 });
  });

  test("writes several frames as one contact sheet, in frame order", async () => {
    const root = await fixtureProject("two-clips");
    const output = join(root, "out");

    const run = await reelIn(
      root,
      "frames",
      ...withWorkers(["--at", "59,0,25,0", "-o", output, "--json"]),
    );

    expect(run.code, run.stdout + run.stderr).toBe(0);
    expect(JSON.parse(run.stdout)).toEqual({
      sheets: [join(output, "sheet-1.png")],
      frames: [0, 25, 59],
      findings: [],
    });
  });

  test("fails with exit 2 on a frame past the end", async () => {
    const root = await fixtureProject("two-clips");

    const run = await reelIn(root, "frames", ...withWorkers(["--at", "10,60", "--json"]));

    expect(run.code).toBe(2);
    expect(JSON.parse(run.stdout)).toEqual({ error: "--at 60 lies past the last frame, 59" });
  });
});
