import { describe, expect, test } from "vitest";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  duration,
  fixtureProject,
  frameHashes,
  linkModules,
  pixel,
  probe,
  project,
  reel,
  reelIn,
  reelWith,
  scaffoldProject,
  videoFrame,
  withWorkers,
} from "./reel.ts";
import { tempDir } from "./temp.ts";

const execFileAsync = promisify(execFile);

describe("reel render", () => {
  test("a draft mounts through an animation frame and paints each seek", async () => {
    const root = await fixtureProject("draft-frames");
    const run = await reelIn(root, "render", "--draft", "--workers", "1", "--json");
    expect(run.code, run.stdout + run.stderr).toBe(0);
    const video = join(root, "render.mp4");
    for (const frame of [0, 1, 2, 3]) {
      const [red, , blue] = await pixel(await videoFrame(video, frame), 80, 45);
      expect(red > blue).toBe(frame % 2 === 0);
    }
  });

  test("renders two clips with a transition at the derived length", async () => {
    const root = await fixtureProject("two-clips");

    const run = await reelIn(root, "render", ...withWorkers(["--json"]));

    expect(run.code, run.stdout + run.stderr).toBe(0);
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

  test("--scale 2 renders the video at twice its size with the same layout", async () => {
    const root = await fixtureProject("two-clips");

    const run = await reelIn(root, "render", ...withWorkers(["--scale", "2", "--json"]));

    expect(run.code, run.stdout + run.stderr).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({ quality: "full", frames: 60, findings: [] });
    const video = join(root, "render.mp4");
    expect(await probe(video)).toMatchObject({ width: 640, height: 360 });
    // The intro's background, where the 1× render has it at (300, 10).
    expect((await pixel(await videoFrame(video, 19), 600, 20))[0]).toBeGreaterThan(230);
  });

  test("an odd-sized video loses its odd row from the 2× capture", async () => {
    const root = await fixtureProject("odd-size");

    const run = await reelIn(root, "render", ...withWorkers(["--json"]));

    expect(run.code, run.stdout + run.stderr).toBe(0);
    expect(await probe(join(root, "render.mp4"))).toMatchObject({ width: 322, height: 180 });
    const [red, green] = await pixel(await videoFrame(join(root, "render.mp4"), 0), 40, 40);
    expect(green).toBeGreaterThan(200);
    expect(red).toBeLessThan(60);
  });

  test("--capture 4 renders at the video's size from a larger capture", async () => {
    const root = await fixtureProject("moving-text");
    const render = (...args: string[]) =>
      reelIn(root, "render", ...withWorkers(["--scene", "zoom", "--range", "30-31", ...args]));

    const [two, four] = await Promise.all([
      render("-o", "two.mp4"),
      render("--capture", "4", "-o", "four.mp4"),
    ]);

    expect(two.code, two.stdout + two.stderr).toBe(0);
    expect(four.code, four.stdout + four.stderr).toBe(0);
    expect(await probe(join(root, "four.mp4"))).toMatchObject({ width: 1920, height: 1080 });
    const [a, b] = await Promise.all([
      videoFrame(join(root, "two.mp4"), 0),
      videoFrame(join(root, "four.mp4"), 0),
    ]);
    expect(a.equals(b)).toBe(false);
  });

  // Frames reach FFmpeg as JPEG, whose BT.601 YCbCr FFmpeg converted about a
  // level dark by default: every patch must land within a level of its BT.709
  // value (JPEG rounds saturated chroma by one), and luma must not lean dark.
  test.each([[[]], [["--draft"]]])(
    "%j renders flat colours at their BT.709 values",
    async (args) => {
      const root = await fixtureProject("flat-colours");

      const run = await reelIn(root, "render", ...withWorkers([...args, "--crf", "0", "--json"]));

      expect(run.code, run.stdout + run.stderr).toBe(0);
      const { width, height } = await probe(join(root, "render.mp4"));
      const yuv = await rawFrame(join(root, "render.mp4"));
      const errors = FLAT_COLOURS.map((want, i) => {
        const x = Math.floor(((i + 0.5) * width) / FLAT_COLOURS.length);
        const chroma = (height >> 2) * (width >> 1) + (x >> 1);
        const got = [
          yuv[(height >> 1) * width + x]!,
          yuv[width * height + chroma]!,
          yuv[width * height * 1.25 + chroma]!,
        ];
        return got.map((value, c) => value - want[c]!);
      });
      expect(Math.max(...errors.flat().map(Math.abs))).toBeLessThanOrEqual(1);
      const lumaBias = errors.reduce((sum, [y]) => sum + y!, 0) / errors.length;
      expect(Math.abs(lumaBias)).toBeLessThan(0.25);
    },
  );

  test.each([
    [["--output", "video.webm"], '--output must end in .mp4 or .mkv, got "video.webm"'],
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
  ])("fails with exit 2 on %j", async (args, error) => {
    const root = await fixtureProject("two-clips");

    const run = await reelIn(root, "render", ...args, "--json");

    expect(run.code).toBe(2);
    expect(JSON.parse(run.stdout)).toEqual({ error });
  });

  test("--help names each codec's encoder, limits and defaults", async () => {
    const run = await reel("render", "--help");

    expect(run.stdout).toContain(
      "H.264 (default, libx264): --crf 0–51, --preset ultrafast through placebo (18/medium, draft 28/ultrafast).\n" +
        "AV1 (10-bit libsvtav1): --crf 0–63, --preset 0–13 (32/7, draft 40/10).",
    );
  });

  test("rejects a numeric H.264 preset", async () => {
    const root = await fixtureProject("two-clips");
    const run = await reelIn(root, "render", "--codec", "h264", "--preset", "7", "--json");
    expect(run.code).toBe(2);
    expect(JSON.parse(run.stdout).error).toContain("--preset for h264");
  });

  test("--fps 60 renders a 30 fps video as long, with twice the frames, every other one the 30 fps frame", async () => {
    const root = await scaffoldProject();
    // A lossless encode, so equal captures decode to equal frames.
    const render = (...args: string[]) =>
      reelIn(root, "render", ...withWorkers(["--range", "0-29", "--crf", "0", "--json", ...args]));

    const [at30, at60] = await Promise.all([
      render("-o", "30.mp4"),
      render("--fps", "60", "-o", "60.mp4"),
    ]);

    expect(at30.code, at30.stdout + at30.stderr).toBe(0);
    expect(at60.code, at60.stdout + at60.stderr).toBe(0);
    expect(JSON.parse(at30.stdout)).toMatchObject({ fps: 30, frames: 30, seconds: 1 });
    expect(JSON.parse(at60.stdout)).toMatchObject({ fps: 60, frames: 60, seconds: 1 });
    expect(await probe(join(root, "60.mp4"))).toMatchObject({ frames: 60, fps: "60/1" });
    expect(await duration(join(root, "60.mp4"))).toBe(await duration(join(root, "30.mp4")));
    const [hashes30, hashes60] = await Promise.all([
      frameHashes(join(root, "30.mp4")),
      frameHashes(join(root, "60.mp4")),
    ]);
    expect(hashes60.filter((_, i) => i % 2 === 0)).toEqual(hashes30);
    // The frames between show the motion between, not a copy of a neighbour.
    const between = hashes60.filter(
      (hash, i) => i % 2 === 1 && hash !== hashes60[i - 1] && hash !== hashes60[i + 1],
    );
    expect(between.length).toBeGreaterThan(20);
  });

  test("at twice the fps, a one-frame clip sees the frame between: 0, then 0.5", async () => {
    const root = await project({
      "src/video.tsx": `import { Clip, Reel, Montage, useFrame } from "reel";

function Probe() {
  const frame = useFrame();
  return <div style={{ position: "absolute", inset: 0, background: frame === 0 ? "#ff0000" : frame === 0.5 ? "#00ff00" : "#0000ff" }} />;
}

export default function Video() {
  return (
    <Reel width={64} height={36} fps={30}>
      <Montage>
        <Clip frames={1}><Probe /></Clip>
        <Clip frames={1}><Probe /></Clip>
      </Montage>
    </Reel>
  );
}
`,
    });
    await linkModules(root);

    const run = await reelIn(root, "render", ...withWorkers(["--fps", "60", "--json"]));

    expect(run.code, run.stdout + run.stderr).toBe(0);
    const colours = await Promise.all(
      [0, 1, 2, 3].map(async (i) => pixel(await videoFrame(join(root, "render.mp4"), i), 32, 18)),
    );
    const named = colours.map(([r, g]) => (r > 200 ? "0" : g > 200 ? "0.5" : "other"));
    expect(named).toEqual(["0", "0.5", "0", "0.5"]);
  });

  test("fails with exit 2 on a --fps that is not a whole number from 1 to 240", async () => {
    const root = await fixtureProject("two-clips");

    for (const fps of ["29.97", "0", "241"]) {
      const run = await reelIn(root, "render", "--fps", fps, "--json");

      expect(run.code, fps).toBe(2);
      expect(JSON.parse(run.stdout).error, fps).toContain("fps");
    }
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

  test("renders a range counted from the end of the scene", async () => {
    const root = await fixtureProject("two-clips");
    const render = (range: string, output: string) =>
      reelIn(
        root,
        "render",
        ...withWorkers(["--scene", "chart", "--range", range, "--draft", "--crf", "0"]),
        "-o",
        output,
        "--json",
      );

    // chart has 40 frames: -28 is its frame 12, while its bars still grow.
    const run = await render("10--28", "end.mp4");
    const same = await render("10-12", "same.mp4");

    expect(run.code, run.stdout + run.stderr).toBe(0);
    expect(same.code, same.stdout + same.stderr).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({ frames: 3 });
    expect(await frameHashes(join(root, "end.mp4"))).toEqual(
      await frameHashes(join(root, "same.mp4")),
    );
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

  test("fails with exit 2 naming the install command when Chromium is not installed", async () => {
    const root = await fixtureProject("two-clips");
    const browsers = await tempDir("browsers");
    const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browsers };

    const json = await reelWith({ cwd: root, env }, "render", ...withWorkers(["--json"]));
    const text = await reelWith({ cwd: root, env }, "render", ...withWorkers([]));

    const { error } = JSON.parse(json.stdout) as { error: string };
    expect(json.code).toBe(2);
    expect(error).toMatch(
      /^Chromium is not installed at \S+; run `node "\S+\/cli\.js" install chromium`$/,
    );
    expect(error).toContain(browsers);
    expect(text.code).toBe(2);
    expect(text.stderr.trim().split("\n")).toEqual([`reel: ${error}`]);
  });
});

/**
 * Limited-range BT.709 Y, Cb and Cr of the patches of
 * `test/fixtures/flat-colours`, left to right, unrounded.
 */
const FLAT_COLOURS: [number, number, number][] = [
  [30.24, 131.04, 126], // #0d1117
  [43.48, 128, 128], // #202020
  [125.93, 128, 128], // #808080
  [218.64, 131.34, 124.68], // #e6edf3
  [62.56, 102.34, 240], // #ff0000
  [172.63, 41.66, 26.27], // #00ff00
  [31.81, 240, 117.73], // #0000ff
  [187.86, 33.27, 158.62], // #ffcc00
];

/** The first frame of an MP4 as its yuv420p planes, undecoded to RGB so no conversion blurs the check. */
async function rawFrame(path: string): Promise<Buffer> {
  const { stdout } = await execFileAsync(
    "ffmpeg",
    ["-v", "error", "-i", path, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "yuv420p", "-"],
    { encoding: "buffer" },
  );
  return stdout;
}
