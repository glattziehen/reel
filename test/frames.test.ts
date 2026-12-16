import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, test } from "vitest";
import type { VideoInfo } from "../src/browser/session.ts";
import { scopeOf, spread, Timeline } from "../src/frames/pick.ts";
import { cropRegion } from "../src/frames/crop.ts";
import { paginate, SHEET_BUDGET, sheetHtml } from "../src/frames/sheets.ts";
import { decodePng, type Pixels } from "../src/checks/png.ts";
import { fixtureProject, pixel, probe, reel, reelIn, withWorkers } from "./reel.ts";
import { tempDir } from "./temp.ts";

const run = promisify(execFile);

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
    const mixed = await reelIn(
      root,
      "frames",
      ...withWorkers(["--at", "-1,0", "--range", "-10--1", "--count", "2", "--json"]),
    );
    const open = await reelIn(
      root,
      "frames",
      ...withWorkers(["--range", "50--1", "--count", "2", "--json"]),
    );

    expect(last.code, last.stdout + last.stderr).toBe(0);
    expect(JSON.parse(last.stdout)).toMatchObject({
      sheets: [join(root, ".reel/frames/frame-59.png")],
      frames: [59],
    });
    expect(JSON.parse(mixed.stdout).frames).toEqual([0, 50, 59]);
    expect(JSON.parse(open.stdout).frames).toEqual([50, 59]);
  });

  test("fails with exit 2 on a negative frame before the start or a range resolved backwards", async () => {
    const root = await fixtureProject("two-clips");

    const before = await reelIn(root, "frames", ...withWorkers(["--at", "-61", "--json"]));
    const backwards = await reelIn(root, "frames", ...withWorkers(["--range", "50--20", "--json"]));
    const parsed = await reelIn(root, "frames", ...withWorkers(["--range", "-1--5", "--json"]));
    const early = await reelIn(root, "frames", ...withWorkers(["--range", "20--100", "--json"]));

    expect(before.code).toBe(2);
    expect(JSON.parse(before.stdout)).toEqual({
      error: "--at -61 lies before the first frame, -60 from the end",
    });
    expect(backwards.code).toBe(2);
    expect(JSON.parse(backwards.stdout)).toEqual({
      error: "--range 50--20 ends before it starts: 50-40",
    });
    expect(JSON.parse(early.stdout)).toEqual({
      error: "--range 20--100 ends before the first frame, -60 from the end",
    });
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
});

// test/fixtures/eyes: intro 0-59, bars 45-134 (entering over intro's last
// 15 frames), outro 135-179 with credits 150-179 inside it; 30 fps.
const eyes: Pick<VideoInfo, "fps" | "frames" | "clips"> = {
  fps: 30,
  frames: 180,
  clips: [
    { id: "0", parentId: null, name: "intro", start: 0, frames: 60, overlap: 0 },
    { id: "1", parentId: null, name: "bars", start: 45, frames: 90, overlap: 15 },
    { id: "2", parentId: null, name: "outro", start: 135, frames: 45, overlap: 0 },
    { id: "2.0", parentId: "2", name: "credits", start: 150, frames: 30, overlap: 0 },
  ],
};

describe("reel frames", () => {
  test("with no flag, shows every named clip early, at its middle and late", async () => {
    const root = await fixtureProject("eyes");

    const run = await reelIn(root, "frames", ...withWorkers(["--json"]));

    expect(run.code, run.stdout + run.stderr).toBe(0);
    const frames = join(root, ".reel/frames");
    // outro's middle and late frames show credits, so credits' own stand for them.
    expect(JSON.parse(run.stdout)).toEqual({
      sheets: [join(frames, "sheet-1.png"), join(frames, "sheet-2.png")],
      frames: [15, 30, 44, 60, 90, 119, 146, 157, 165, 172],
      findings: [],
    });
  });

  test("--cuts adds a strip across every cut, and a single --at frame stays a full-size PNG", async () => {
    const root = await fixtureProject("eyes");

    // 45 is also a cut, so its strip shows the full-size capture.
    const run = await reelIn(root, "frames", ...withWorkers(["--at", "45", "--cuts", "--json"]));

    expect(run.code, run.stdout + run.stderr).toBe(0);
    const frames = join(root, ".reel/frames");
    expect(JSON.parse(run.stdout)).toEqual({
      sheets: [
        join(frames, "frame-45.png"),
        join(frames, "cuts-1.png"),
        join(frames, "cuts-2.png"),
      ],
      // Strips around the cuts at 45, 60, 135 and 150.
      frames: [
        39, 44, 45, 46, 51, 54, 59, 60, 61, 66, 129, 134, 135, 136, 141, 144, 149, 150, 151, 156,
      ],
      findings: [],
    });
    // Sheet tiles may be JPEG; the still is the capture itself, so it must
    // be a PNG, which decodePng checks by its signature.
    expect(await decodePng(await readFile(join(frames, "frame-45.png")))).toMatchObject({
      width: 640,
      height: 360,
    });
    // Frames 39, 44 and 45 show the intro's cream ground: in the first strip
    // they are three cream runs, the PNG still between two JPEG tiles.
    expect(creamRuns(await decodePng(await readFile(join(frames, "cuts-1.png"))))).toBe(3);
  });

  test("--scene counts --range in the clip's own frames", async () => {
    const root = await fixtureProject("eyes");

    const run = await reelIn(
      root,
      "frames",
      ...withWorkers(["--scene", "bars", "--range", "0-30", "--count", "4", "--json"]),
    );

    expect(run.code, run.stdout + run.stderr).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({ frames: [0, 10, 20, 30] });
  });

  test("--scene counts a negative frame from the clip's end", async () => {
    const root = await fixtureProject("eyes");

    const run = await reelIn(
      root,
      "frames",
      ...withWorkers(["--scene", "credits", "--at", "-1", "--json"]),
    );

    expect(run.code, run.stdout + run.stderr).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({ frames: [29] });
  });

  test("--scene refuses a frame past the clip's last", async () => {
    const root = await fixtureProject("eyes");

    const run = await reelIn(
      root,
      "frames",
      ...withWorkers(["--scene", "credits", "--at", "30", "--json"]),
    );

    expect(run.code).toBe(2);
    expect(JSON.parse(run.stdout)).toEqual({
      error: '--at 30 lies past the last frame of "credits", 29',
    });
  });

  test("a run replaces the sheets of the run before it", async () => {
    const root = await fixtureProject("eyes");
    await reelIn(root, "frames", ...withWorkers([]));

    await reelIn(root, "frames", ...withWorkers(["--at", "0,1"]));

    expect(await readdir(join(root, ".reel/frames"))).toEqual(["sheet-1.png"]);
  });

  test("--count needs --range", async () => {
    const run = await reel("frames", "--count", "3", "--json");

    expect(run.code).toBe(2);
    expect(JSON.parse(run.stdout)).toEqual({ error: "--count needs --range <a-b>" });
  });
});

describe("reel frames --at --crop", () => {
  test("writes each frame's region alone, enlarged, beside the run's other files", async () => {
    const root = await fixtureProject("flat-colours");
    await reelIn(root, "frames", ...withWorkers(["--at", "0"]));

    // Half of the #202020 patch (x 64-127) and half of the #808080 one (128-191).
    const run = await reelIn(
      root,
      "frames",
      ...withWorkers(["--at", "0", "--crop", "96,0,64,32", "--json"]),
    );

    expect(run.code, run.stdout + run.stderr).toBe(0);
    const path = join(root, ".reel/frames/crop-0-96-0-64x32.png");
    expect(JSON.parse(run.stdout)).toEqual({
      sheets: [path],
      frames: [0],
      crop: { x: 96, y: 0, w: 64, h: 32, scale: 4 },
      findings: [],
    });
    const { width, height, channels, data } = await decodePng(await readFile(path));
    expect([width, height]).toEqual([256, 128]);
    const wrong = [];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const value = x < 128 ? 0x20 : 0x80;
        const at = (y * width + x) * channels;
        if ([0, 1, 2].some((c) => data[at + c] !== value)) wrong.push([x, y]);
      }
    }
    expect(wrong).toEqual([]);
    expect((await readdir(join(root, ".reel/frames"))).sort()).toEqual([
      "crop-0-96-0-64x32.png",
      "frame-0.png",
    ]);
  });

  test("writes one crop per frame, never a sheet", async () => {
    const root = await fixtureProject("two-clips");

    const run = await reelIn(
      root,
      "frames",
      ...withWorkers(["--at", "59,0", "--crop", "0,0,10,10", "--json"]),
    );

    expect(run.code, run.stdout + run.stderr).toBe(0);
    const frames = join(root, ".reel/frames");
    expect(JSON.parse(run.stdout).sheets).toEqual([
      join(frames, "crop-0-0-0-10x10.png"),
      join(frames, "crop-59-0-0-10x10.png"),
    ]);
  });

  test("clamps a region that reaches past the frame to the part on it", async () => {
    const root = await fixtureProject("flat-colours");

    const run = await reelIn(
      root,
      "frames",
      ...withWorkers(["--at", "0", "--crop", "480,-10,100,100", "--json"]),
    );

    expect(run.code, run.stdout + run.stderr).toBe(0);
    expect(JSON.parse(run.stdout).crop).toEqual({ x: 480, y: 0, w: 32, h: 64, scale: 4 });
    const left = await reelIn(
      root,
      "frames",
      ...withWorkers(["--at", "0", "--crop", "-10,0,20,10", "--json"]),
    );
    expect(left.code, left.stdout + left.stderr).toBe(0);
    expect(JSON.parse(left.stdout).crop).toEqual({ x: 0, y: 0, w: 10, h: 10, scale: 4 });
    const path = join(root, ".reel/frames/crop-0-480-0-32x64.png");
    const { width, height } = await decodePng(await readFile(path));
    expect([width, height]).toEqual([128, 256]);
    expect(await pixel(await readFile(path), 64, 128)).toEqual([0xff, 0xcc, 0x00]);
  });

  test("a region off the frame, a malformed one, and --crop without --at alone are usage errors", async () => {
    const root = await fixtureProject("flat-colours");
    const crop = (...args: string[]) => reelIn(root, "frames", ...args, "--json");

    const runs = await Promise.all([
      crop("--at", "0", "--crop", "512,0,10,10"),
      crop("--at", "0", "--crop", "0,0,0,10"),
      crop("--at", "0", "--crop", "0,0,10.5,10"),
      crop("--at", "0", "--crop", "0,0,10"),
      crop("--crop", "0,0,10,10"),
      crop("--at", "0", "--range", "0-0", "--crop", "0,0,10,10"),
      crop("--at", "0", "--cuts", "--crop", "0,0,10,10"),
    ]);

    expect(runs.map((run) => run.code)).toEqual([2, 2, 2, 2, 2, 2, 2]);
    const [outside, ...rest] = runs.map((run) => JSON.parse(run.stdout).error);
    expect(outside).toBe("--crop 512,0,10,10 lies outside the 512×64 frame");
    expect(rest.slice(0, 3)).toEqual(
      ["0,0,0,10", "0,0,10.5,10", "0,0,10"].map(
        (value) =>
          `--crop must be x,y,w,h: whole video pixels, width and height at least 1, got "${value}"`,
      ),
    );
    for (const error of rest.slice(3)) expect(error).toMatch(/^--crop takes --at <f,…> alone/);
  });

  test("a file's frames take no crop", async () => {
    const dir = await tempDir();
    await recording(join(dir, "demo.mp4"));

    const run = await reelIn(
      dir,
      "frames",
      "demo.mp4",
      "--at",
      "0",
      "--crop",
      "0,0,10,10",
      "--json",
    );

    expect(run.code).toBe(2);
    expect(JSON.parse(run.stdout).error).toMatch(/^--crop takes --at <f,…> alone/);
  });
});

describe("cropping a frame", () => {
  test("enlarges a small region at most 4 times, and keeps a large one within a sheet's pixels", () => {
    const canvas = { width: 3840, height: 2160 };

    expect(cropRegion({ x: 10, y: 10, w: 100, h: 20 }, canvas).scale).toBe(4);
    const whole = cropRegion({ x: 0, y: 0, w: 3840, h: 2160 }, canvas);
    expect(
      Math.floor(whole.w * whole.scale) * Math.floor(whole.h * whole.scale),
    ).toBeLessThanOrEqual(SHEET_BUDGET);
    expect(whole.w * whole.scale * whole.h * whole.scale).toBeCloseTo(SHEET_BUDGET);
  });
});

describe("choosing and labelling frames", () => {
  test("a tile's label names its frame, time and every named clip showing", () => {
    const scope = scopeOf(eyes);

    expect(new Timeline(eyes).label(50, scope)).toBe("f50 · 1.67s · intro · bars");
    expect(new Timeline(eyes).label(160, scope)).toBe("f160 · 5.33s · outro · credits");
  });

  test("with --scene, labels count from the clip's first frame", () => {
    expect(new Timeline(eyes).label(160, scopeOf(eyes, "credits"))).toBe(
      "f10 · 0.33s · outro · credits",
    );
  });

  test("sheets carry each tile's label", () => {
    const scope = scopeOf(eyes);
    const tiles = [50, 160].map((frame) => ({
      image: Buffer.alloc(0),
      label: new Timeline(eyes).label(frame, scope),
    }));

    const [sheet] = paginate("frames", "overview", { width: 640, height: 360 }, [{ tiles }]);

    const html = sheetHtml(sheet!);
    expect(html).toContain("<figcaption>f50 · 1.67s · intro · bars</figcaption>");
    expect(html).toContain("<figcaption>f160 · 5.33s · outro · credits</figcaption>");
  });

  test("a sheet gives a long label as many lines as it needs", () => {
    const label = "f120 · 4.00s · chapter-one-opening · long-introduction-headline";
    const rows = [{ heading: "cut at f120 · 4.00s", tiles: [{ image: Buffer.alloc(0), label }] }];

    const [sheet] = paginate("cuts", "cuts", { width: 1080, height: 1920 }, rows);

    // A 180 px tile holds 18 characters a line.
    expect(sheet!.tile.width).toBe(180);
    expect(sheet!.text.caption).toBe(4);
    expect(sheetHtml(sheet!)).toContain("height: 84px");
  });

  test("a cut names the clips that end and start at it", () => {
    expect(
      new Timeline(eyes)
        .cuts(scopeOf(eyes))
        .map(({ frame, ends, starts }) => ({ frame, ends, starts })),
    ).toEqual([
      { frame: 45, ends: [], starts: ["bars"] },
      { frame: 60, ends: ["intro"], starts: [] },
      { frame: 135, ends: ["bars"], starts: ["outro"] },
      { frame: 150, ends: [], starts: ["credits"] },
    ]);
  });

  test("--scene keeps only the cuts inside the clip", () => {
    expect(new Timeline(eyes).cuts(scopeOf(eyes, "outro")).map((cut) => cut.frame)).toEqual([150]);
  });

  test("a video with no named clip is shown early, middle and late", () => {
    const plain = { fps: 30, frames: 90, clips: [] };

    expect(new Timeline(plain).overview(scopeOf(plain))).toEqual([15, 45, 74]);
  });
});

describe("choosing frames, edge cases", () => {
  test("a clip its parent cuts off entirely makes no cut", () => {
    const info = {
      fps: 10,
      frames: 120,
      clips: [
        { id: "0", parentId: null, name: "short", start: 0, frames: 30, overlap: 0 },
        { id: "0.0", parentId: "0", name: "late", start: 60, frames: 30, overlap: 0 },
      ],
    };

    expect(new Timeline(info).cuts(scopeOf(info)).map((cut) => cut.frame)).toEqual([30]);
  });

  test("--count asks for no more frames than the range holds", () => {
    expect(spread(0, 1, 4_294_967_296)).toEqual([0, 1]);
  });

  test("plans a sequence of two thousand named clips in well under a second", () => {
    const info = {
      fps: 30,
      frames: 60_000,
      clips: Array.from({ length: 2000 }, (_, i) => ({
        id: String(i),
        parentId: null,
        name: `clip-${i}`,
        start: i * 30,
        frames: 30,
        overlap: 0,
      })),
    };
    const started = performance.now();

    const timeline = new Timeline(info);
    const frames = timeline.overview(scopeOf(info));
    timeline.cuts(scopeOf(info));

    expect(frames).toHaveLength(6000);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("reel frames, failures", () => {
  test("checks a huge --range against the video before listing its frames", async () => {
    const root = await fixtureProject("two-clips");

    const run = await reelIn(
      root,
      "frames",
      ...withWorkers(["--range", "0-4294967295", "--count", "4294967296", "--json"]),
    );

    expect(run.code).toBe(2);
    expect(JSON.parse(run.stdout)).toEqual({
      error: "--range 0-4294967295 ends after the last frame, 59",
    });
  });

  test("a failed publish keeps the sheets of the run before", async () => {
    const root = await fixtureProject("two-clips");
    const output = join(root, "out");
    await reelIn(root, "frames", ...withWorkers(["--at", "0,1", "-o", output]));
    // A directory where the frame file goes makes its move fail.
    await mkdir(join(output, "frame-5.png", "blocker"), { recursive: true });

    const run = await reelIn(root, "frames", ...withWorkers(["--at", "5", "--cuts", "-o", output]));

    expect(run.code).toBe(2);
    expect((await readdir(output)).sort()).toEqual(["frame-5.png", "sheet-1.png"]);
  });
});

/**
 * A 4 s, 640×360 screen recording on white: ten keys typed from 0.5 s, 0.1 s
 * apart, at (40, 40); a panel at (320, 120), 280×200, from 2 s; a caret
 * blinking at (200, 40) from 3 s, every half second.
 */
async function recording(path: string): Promise<void> {
  const keys = Array.from(
    { length: 10 },
    (_, k) =>
      `drawbox=x=${40 + 12 * k}:y=40:w=8:h=14:color=black:t=fill:enable='gte(t,${0.5 + 0.1 * k})'`,
  );
  const filter = [
    ...keys,
    "drawbox=x=320:y=120:w=280:h=200:color=blue:t=fill:enable='gte(t,2)'",
    "drawbox=x=200:y=40:w=2:h=14:color=black:t=fill:enable='gte(t,3)*lt(mod(t,1),0.5)'",
  ].join(",");
  await run("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    "color=white:s=640x360:r=30:d=4",
    "-vf",
    filter,
    "-c:v",
    "libx264",
    "-crf",
    "8",
    "-pix_fmt",
    "yuv420p",
    path,
  ]);
}

describe("reel frames <file>", () => {
  test("outside a project: a sheet of the file and its changes, in seconds and source pixels, without the caret", async () => {
    const dir = await tempDir();
    await recording(join(dir, "demo.mp4"));

    const result = await reelIn(dir, "frames", "demo.mp4", "--json");

    expect(result.code, result.stderr).toBe(0);
    const json = JSON.parse(result.stdout);
    expect(json).toMatchObject({ width: 640, height: 360, duration: 4, findings: [] });
    const near = (value: number, to: number, within: number) =>
      expect(Math.abs(value - to)).toBeLessThanOrEqual(within);
    expect(json.changes).toHaveLength(2);
    const [typing, panel] = json.changes;
    // From the first key to the frame after the last, 1.4 s + 1/30, rounded up.
    expect(typing).toMatchObject({ t0: 0.5, t1: 1.434 });
    expect(panel).toMatchObject({ t0: 2, t1: 2.034 });
    for (const [box, want] of [
      [typing.box, { x: 40, y: 40, w: 116, h: 14 }],
      [panel.box, { x: 320, y: 120, w: 280, h: 200 }],
    ] as const) {
      for (const key of ["x", "y", "w", "h"] as const) near(box[key], want[key], 3);
    }
    // The first frame, the settled picture after each change, the last, and more to make six.
    expect(json.times).toHaveLength(6);
    expect(json.times).toEqual(expect.arrayContaining([0, 1.434, 2.034, 3.967]));
    expect(json.sheets).toEqual([join(dir, ".reel/frames/footage-1.png")]);
  });

  test("--at shows the frame on screen at that second at full size, and replaces the last run's sheets", async () => {
    const dir = await tempDir();
    await recording(join(dir, "demo.mp4"));
    await reelIn(dir, "frames", "demo.mp4");

    const result = await reelIn(dir, "frames", "demo.mp4", "--at", "2.01", "--json");

    expect(result.code, result.stderr).toBe(0);
    const json = JSON.parse(result.stdout);
    expect(json.times).toEqual([2]);
    const path = join(dir, ".reel/frames/footage-2.000s.png");
    expect(json.sheets).toEqual([path]);
    expect(await readdir(join(dir, ".reel/frames"))).toEqual(["footage-2.000s.png"]);
    // The tile is the file's size, with the sheet's title and label around it.
    expect((await probe(path)).width).toBeGreaterThanOrEqual(640);
  });

  test("grid lines are a sharp magenta core between dark casing, even on white and on magenta", async () => {
    const colours = ["white", "0xff2bd6"];

    const found = await Promise.all(colours.map((colour) => gridColumns(colour)));

    for (const [i, lines] of found.entries()) {
      // 320 px wide at full size: lines at 100, 200 and 300.
      expect(lines, colours[i]).toHaveLength(3);
      expect([lines[1]! - lines[0]!, lines[2]! - lines[1]!], colours[i]).toEqual([100, 100]);
    }
  });

  test("a time it reports, copied into --at, shows that frame", async () => {
    const dir = await tempDir();
    await recording(join(dir, "demo.mp4"));
    const overview = JSON.parse((await reelIn(dir, "frames", "demo.mp4", "--json")).stdout);
    const settled = overview.changes[0].t1;

    const again = JSON.parse(
      (await reelIn(dir, "frames", "demo.mp4", "--at", String(settled), "--json")).stdout,
    );

    expect(again.times).toEqual([settled]);
  });

  test("frames that share one timestamp count once, and the overview ends", async () => {
    const dir = await tempDir();
    await run("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=s=64x36:r=10:d=0.5",
      "-vf",
      "setpts=0",
      "-fps_mode",
      "passthrough",
      "-c:v",
      "ffv1",
      join(dir, "same.mkv"),
    ]);

    const result = await reelIn(dir, "frames", "same.mkv", "--json");

    expect(result.code, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout).times).toEqual([0]);
  });

  test("on footage of uneven rate, the overview still ends with distinct frames", async () => {
    const dir = await tempDir();
    // Six frames: five within a millisecond, then one at 10 s.
    await run("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=red:s=64x36:r=10:d=0.6",
      "-vf",
      "setpts='if(lt(N,5),N*0.001,10)/TB'",
      "-fps_mode",
      "passthrough",
      "-c:v",
      "libx264",
      "-bf",
      "0",
      "-video_track_timescale",
      "100000",
      join(dir, "uneven.mp4"),
    ]);

    const result = await reelIn(dir, "frames", "uneven.mp4", "--json");

    expect(result.code, result.stderr).toBe(0);
    const { times } = JSON.parse(result.stdout);
    expect(new Set(times).size).toBe(times.length);
    expect(times).toHaveLength(6);
  });

  test("a file that is not video, and the project's own flags, are usage errors", async () => {
    const dir = await tempDir();
    await writeFile(join(dir, "notes.txt"), "not a video");
    await recording(join(dir, "demo.mp4"));

    const [text, cuts, workers] = await Promise.all([
      reelIn(dir, "frames", "notes.txt", "--json"),
      reelIn(dir, "frames", "demo.mp4", "--cuts", "--json"),
      reelIn(dir, "frames", "demo.mp4", "--workers", "2", "--json"),
    ]);

    expect(text.code).toBe(2);
    expect(JSON.parse(text.stdout).error).toMatch(/notes\.txt cannot be read as video/);
    expect(cuts.code).toBe(2);
    expect(JSON.parse(cuts.stdout).error).toMatch(/--cuts/);
    expect(workers.code).toBe(2);
  });
});

/**
 * Runs of at least 100 pixels within 4 levels of the eyes fixture's cream
 * (#f4efe6), along the row 150 px below the first row that shows it: inside
 * the first strip's tiles, below the title.
 */
function creamRuns({ width, height, channels, data }: Pixels): number {
  const cream = [0xf4, 0xef, 0xe6];
  const isCream = (x: number, y: number) =>
    cream.every((value, c) => Math.abs(data[(y * width + x) * channels + c]! - value) <= 4);
  let top = 0;
  while (top < height && !Array.from({ length: width }, (_, x) => isCream(x, top)).some(Boolean))
    top++;
  let runs = 0;
  let length = 0;
  for (let x = 0; x <= width; x++) {
    if (x < width && isCream(x, top + 150)) {
      length++;
      continue;
    }
    if (length >= 100) runs++;
    length = 0;
  }
  return runs;
}

/**
 * Columns of a `reel frames --at 0` sheet of a flat 320x180 clip where, in a
 * row through the tile below the labels, a magenta core sits between two
 * pixels of casing darker than both the core and the picture.
 */
async function gridColumns(colour: string): Promise<number[]> {
  const dir = await tempDir();
  const input = `color=${colour}:s=320x180:r=10:d=0.3`;
  await run("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    input,
    "-pix_fmt",
    "yuv420p",
    join(dir, "flat.mp4"),
  ]);
  const result = await reelIn(dir, "frames", "flat.mp4", "--at", "0", "--json");
  expect(result.code, result.stderr).toBe(0);
  const sheet = await decodePng(await readFile(JSON.parse(result.stdout).sheets[0]));
  const pixel = (x: number, y: number) => {
    const at = (y * sheet.width + x) * sheet.channels;
    return [...sheet.data.subarray(at, at + 3)];
  };
  const y = Math.round(sheet.height / 2);
  const light = (rgb: number[]) => rgb[0]! + rgb[1]! + rgb[2]!;
  const lines: number[] = [];
  for (let x = 1; x < sheet.width - 1; x++) {
    const [left, core, right] = [pixel(x - 1, y), pixel(x, y), pixel(x + 1, y)];
    const isCore = core.every((value, i) => Math.abs(value - [255, 43, 214][i]!) <= 2);
    if (isCore && light(left) < 350 && light(right) < 350) lines.push(x);
  }
  return lines;
}

describe("decodePng", () => {
  test("decodes a PNG smaller than zlib's least output chunk", async () => {
    // The text region of a block clipped to a sliver at the canvas edge.
    const dir = await tempDir();
    const path = join(dir, "dot.png");
    await run("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=red:s=1x1,format=rgba",
      "-frames:v",
      "1",
      "-pix_fmt",
      "rgba",
      path,
    ]);

    expect(await decodePng(await readFile(path))).toMatchObject({
      width: 1,
      height: 1,
      channels: 4,
    });
  });
});
