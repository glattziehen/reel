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

  test("footage at the video's own size keeps its finest detail through the 2× capture", async () => {
    const root = await project({
      "src/video.tsx": `import { Reel } from "reel";
import clip from "./clip.mp4";

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10} frames={2}>
      <video src={clip} muted style={{ width: "100%", height: "100%" }} />
    </Reel>
  );
}
`,
    });
    await linkModules(root);
    const clip = join(root, "src/clip.mp4");
    // Every pixel differs from its neighbours, as at the edges of small type.
    const noise =
      "color=black:s=320x180:r=10,format=yuv420p,geq=lum='60+random(1)*120':cb=128:cr=128";
    await execFileAsync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      noise,
      "-frames:v",
      "2",
      "-qp",
      "0",
      clip,
    ]);

    const run = await reelIn(root, "render", ...withWorkers(["--crf", "0", "--json"]));

    expect(run.code, run.stdout + run.stderr).toBe(0);
    const [source, rendered] = await Promise.all([
      rawFrame(clip),
      rawFrame(join(root, "render.mp4")),
    ]);
    const lumas = 320 * 180;
    let error = 0;
    for (let i = 0; i < lumas; i++) error += Math.abs(source[i]! - rendered[i]!);
    // The noise lies 30 levels from its mean; smooth enlarging left an error of 19.
    expect(error / lumas).toBeLessThan(3);
  });

  test("footage enlarged by a transform, zoom() or its box, even along one axis, has no halo at an edge", async () => {
    const root = await project({
      "src/video.tsx": `import { Clip, Montage, Reel, zoom } from "reel";
import clip from "./clip.mp4";

export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <style>{"body { background: #808080 }"}</style>
      <Montage>
        <Clip frames={1}><video src={clip} muted style={{ scale: 1.5, transform: "scale(1.5)", transformOrigin: "0 0" }} /></Clip>
        <Clip frames={1}><video src={clip} muted style={{ width: 320, height: 180, objectViewBox: zoom([40, 20, 80, 45], 0.9) }} /></Clip>
        <Clip frames={1}><video src={clip} muted style={{ width: 320, height: 180, objectFit: "cover" }} /></Clip>
        <Clip frames={1}><video src={clip} muted style={{ transform: "perspective(400px) translateZ(200px)", transformOrigin: "0 0" }} /></Clip>
        <Clip frames={1}><video src={clip} muted style={{ transform: "translate(-160px) scale(4, 0.5)", transformOrigin: "0 0" }} /></Clip>
        <Clip frames={1}><video src={clip} muted style={{ width: 320, height: 90, objectFit: "fill" }} /></Clip>
        <Clip frames={1}><video src={clip} muted style={{ transform: "translate(200px) rotate(90deg) scale(0.6, 1.77)", transformOrigin: "0 0" }} /></Clip>
      </Montage>
    </Reel>
  );
}
`,
    });
    await linkModules(root);
    const edge =
      "color=black:s=160x90:r=10,format=yuv420p,geq=lum='if(lt(X,80)*lt(Y,45)+gte(X,80)*gte(Y,45),70,180)':cb=128:cr=128";
    await execFileAsync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      edge,
      "-frames:v",
      "7",
      "-qp",
      "0",
      join(root, "src/clip.mp4"),
    ]);

    const run = await reelIn(root, "render", ...withWorkers(["--crf", "0", "--json"]));

    expect(run.code, run.stdout + run.stderr).toBe(0);
    const { stdout } = await execFileAsync(
      "ffmpeg",
      [
        "-v",
        "error",
        "-i",
        join(root, "render.mp4"),
        "-vf",
        "extractplanes=y,crop=320:1:0:40",
        "-f",
        "rawvideo",
        "-",
      ],
      { encoding: "buffer" },
    );
    const ranges = [0, 1, 2, 3, 4, 5, 6].map((frame) => {
      const row = stdout.subarray(frame * 320, (frame + 1) * 320);
      return [Math.min(...row), Math.max(...row)];
    });
    // The edge runs from 70 to 180; sharpened at full strength, it reached 51.
    for (const [low, high] of ranges) {
      expect(low).toBeGreaterThan(63);
      expect(low).toBeLessThan(72);
      expect(high).toBeGreaterThan(178);
      expect(high).toBeLessThan(187);
    }
  });

  test("a thin white line on black moves evenly, a quarter of a pixel a frame", async () => {
    const root = await project({
      "src/video.tsx": `import { Reel, useFrame } from "reel";

export default function Video() {
  const x = 20 + useFrame() / 4;
  return (
    <Reel width={64} height={36} fps={10} frames={9}>
      <style>{"body { background: #000 }"}</style>
      <svg width="64" height="36" style={{ display: "block" }}>
        <rect x={x} y={8} width={1.5} height={20} fill="#fff" />
      </svg>
    </Reel>
  );
}
`,
    });
    await linkModules(root);

    const run = await reelIn(root, "render", ...withWorkers(["--crf", "0", "--json"]));

    expect(run.code, run.stdout + run.stderr).toBe(0);
    const { stdout } = await execFileAsync(
      "ffmpeg",
      [
        "-v",
        "error",
        "-i",
        join(root, "render.mp4"),
        "-vf",
        "extractplanes=y,crop=64:1:0:18",
        "-f",
        "rawvideo",
        "-",
      ],
      { encoding: "buffer" },
    );
    const centres = Array.from({ length: 9 }, (_, frame) => {
      const row = [...stdout.subarray(frame * 64, (frame + 1) * 64)].map((value) => value - 16);
      return row.reduce((sum, v, x) => sum + v * x, 0) / row.reduce((sum, v) => sum + v, 0);
    });
    const steps = centres.slice(1).map((centre, i) => centre - centres[i]!);
    // Black and white leave a filter that overshoots no room, so it pushes the line about.
    for (const step of steps) expect(Math.abs(step - 0.25)).toBeLessThan(0.05);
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
