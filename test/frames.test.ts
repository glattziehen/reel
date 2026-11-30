import { describe, expect, test } from "vitest";
import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { VideoInfo } from "../src/browser/session.ts";
import { scopeOf, spread, Timeline } from "../src/frames/pick.ts";
import { paginate, sheetHtml } from "../src/frames/sheets.ts";
import { fixtureProject, probe, reel, reelIn, withWorkers } from "./reel.ts";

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

  test("--cuts adds a strip across every cut, and a single --at frame stays full size", async () => {
    const root = await fixtureProject("eyes");

    const run = await reelIn(root, "frames", ...withWorkers(["--at", "100", "--cuts", "--json"]));

    expect(run.code, run.stdout + run.stderr).toBe(0);
    const frames = join(root, ".reel/frames");
    expect(JSON.parse(run.stdout)).toEqual({
      sheets: [
        join(frames, "frame-100.png"),
        join(frames, "cuts-1.png"),
        join(frames, "cuts-2.png"),
      ],
      // Strips around the cuts at 45, 60, 135 and 150, and frame 100.
      frames: [
        39, 44, 45, 46, 51, 54, 59, 60, 61, 66, 100, 129, 134, 135, 136, 141, 144, 149, 150, 151,
        156,
      ],
      findings: [],
    });
    expect(await probe(join(frames, "frame-100.png"))).toMatchObject({ width: 640, height: 360 });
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
      error: "--range ending at 4294967295 lies past the last frame, 59",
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
