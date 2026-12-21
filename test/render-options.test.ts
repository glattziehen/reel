import { expect, test } from "vitest";
import { render } from "../src/cli/commands/render.ts";
import { UsageError } from "../src/cli/parse.ts";
import { fixtureProject, reelIn } from "./reel.ts";

test("the CLI reports a bad render option as JSON with exit 2", async () => {
  const root = await fixtureProject("two-clips");
  const run = await reelIn(root, "render", "--output", "video.webm", "--json");
  expect(run.code).toBe(2);
  expect(JSON.parse(run.stdout)).toEqual({
    error: '--output must end in .mp4 or .mkv, got "video.webm"',
  });
});

test.each([
  [["-o", "video"], '--output must end in .mp4 or .mkv, got "video"'],
  [["--codec", "vp9"], '--codec must be h264 or av1, got "vp9"'],
  [
    ["--codec", "constructor", "--preset", "medium"],
    '--codec must be h264 or av1, got "constructor"',
  ],
  [["--crf", "52"], "--crf must be at most 51 for h264, got 52"],
  [["--codec", "av1", "--crf", "64"], "--crf must be at most 63 for av1, got 64"],
  [
    ["--codec", "av1", "--preset", "medium"],
    '--preset for av1 must be one of 0, 1, …, 13, got "medium"',
  ],
  [["--codec", "av1", "--preset", "14"], '--preset for av1 must be one of 0, 1, …, 13, got "14"'],
  [["--draft", "--scale", "2"], "--draft cannot be combined with --scale or --capture"],
  [["--draft", "--capture", "4"], "--draft cannot be combined with --scale or --capture"],
  [["--scale", "2", "--capture", "1"], '--capture must be a number >= 2, got "1"'],
])("rejects %j before opening the project", async (args, error) => {
  await expect(render.run(args, true)).rejects.toEqual(new UsageError(error));
});
