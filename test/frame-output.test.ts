import { join } from "node:path";
import { describe, expect, test } from "vitest";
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

  test("negative frames count from the end; the output names them resolved", async () => {
    const root = await fixtureProject("two-clips");

    const last = await reelIn(root, "frames", ...withWorkers(["--at", "-1", "--json"]));

    expect(last.code, last.stdout + last.stderr).toBe(0);
    expect(JSON.parse(last.stdout)).toMatchObject({
      sheets: [join(root, ".reel/frames/frame-59.png")],
      frames: [59],
    });
  });

  test("invalid range syntax and extra arguments exit 2", async () => {
    const root = await fixtureProject("two-clips");

    const parsed = await reelIn(root, "frames", ...withWorkers(["--range", "-1--5", "--json"]));
    expect(parsed.code).toBe(2);
    expect(JSON.parse(parsed.stdout)).toEqual({
      error: '--range must not end before it starts, got "-1--5"',
    });

    const huge = `-${"9".repeat(310)}`;
    const infinite = await reelIn(root, "frames", "--range", `${huge}-${huge}`, "--json");
    expect(infinite.code).toBe(2);
    expect(JSON.parse(infinite.stdout).error).toMatch(/^--range ends must be safe integers/);
    // After `--` a negative number is a positional, not a frame.
    const positional = await reelIn(root, "frames", "--json", "--", "--at", "-1");
    expect(positional.code).toBe(2);
    expect(JSON.parse(positional.stdout)).toEqual({ error: "too many arguments: --at -1" });
  });

  test("fails with exit 2 on a frame past the end", async () => {
    const root = await fixtureProject("two-clips");

    const run = await reelIn(root, "frames", ...withWorkers(["--at", "10,60", "--json"]));

    expect(run.code).toBe(2);
    expect(JSON.parse(run.stdout)).toEqual({ error: "--at 60 lies past the last frame, 59" });
  });

  test("--scene combines a range with a negative frame from the clip's end", async () => {
    const root = await fixtureProject("eyes");

    const run = await reelIn(
      root,
      "frames",
      ...withWorkers([
        "--scene",
        "credits",
        "--at",
        "-1",
        "--range",
        "0--2",
        "--count",
        "3",
        "--json",
      ]),
    );

    expect(run.code, run.stdout + run.stderr).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({ frames: [0, 14, 28, 29] });
  });
});
