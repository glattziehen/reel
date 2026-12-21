import { describe, expect, test } from "vitest";
import { planFrames } from "../src/frames/plan.ts";
import { parseRange } from "../src/cli/parse.ts";
import type { VideoInfo } from "../src/browser/session.ts";
import { frameSpan, scopeOf, spread, Timeline } from "../src/frames/pick.ts";
import { cropRegion } from "../src/frames/crop.ts";
import { paginate, SHEET_BUDGET, sheetHtml } from "../src/frames/sheets.ts";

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

describe("frameSpan", () => {
  // intro 0–29; outro 25–74 inside "body", which is cut at 60.
  const info = {
    frames: 90,
    clips: [
      { id: "0", parentId: null, name: "intro", start: 0, frames: 30, overlap: 0 },
      { id: "1", parentId: null, name: "body", start: 20, frames: 40, overlap: 0 },
      { id: "1.0", parentId: "1", name: "outro", start: 25, frames: 50, overlap: 0 },
    ],
  };

  test("holds every frame of the video", () => {
    expect(frameSpan(info)).toEqual({ first: 0, end: 90 });
  });

  test("takes a range of frames a to b inclusive", () => {
    expect(frameSpan(info, [10, 19])).toEqual({ first: 10, end: 20 });
    expect(frameSpan(info, [89, 89])).toEqual({ first: 89, end: 90 });
  });

  test("rejects a range past the last frame", () => {
    expect(() => frameSpan(info, [80, 90])).toThrow("ends after the last frame, 89");
  });

  test("holds a scene's frames, cut by its ancestors, with the range local to it", () => {
    expect(frameSpan(info, undefined, "intro")).toEqual({ first: 0, end: 30 });
    expect(frameSpan(info, undefined, "outro")).toEqual({ first: 25, end: 60 });
    expect(frameSpan(info, [0, 4], "outro")).toEqual({ first: 25, end: 30 });
    expect(() => frameSpan(info, [0, 35], "outro")).toThrow('last frame of "outro", 34');
  });

  test("names the named clips when the scene does not exist", () => {
    expect(() => frameSpan(info, undefined, "nope")).toThrow(
      'no clip is named "nope"; named clips: intro, body, outro',
    );
  });
});

describe("planning captures", () => {
  const video = { width: 320, height: 180, fps: 10, frames: 60, clips: [] };
  const scene = { ...eyes, width: 640, height: 360 };
  function range(value: string, count = 2) {
    const [from, to] = parseRange(value);
    return { from, to, count };
  }

  test("mixed selections resolve both ends, sort and deduplicate", () => {
    const mixed = planFrames(video, { at: [-1, 0], range: range("-10--1"), cuts: false });
    expect(mixed.gridFrames).toEqual([0, 50, 59]);
    expect(planFrames(video, { range: range("50--1"), cuts: false }).gridFrames).toEqual([50, 59]);
  });

  test("a range in a scene captures the corresponding video frames", () => {
    const { scope, gridFrames } = planFrames(scene, {
      scene: "bars",
      range: range("0-30", 4),
      cuts: false,
    });
    expect(gridFrames).toEqual([45, 55, 65, 75]);
    expect(gridFrames.map((frame) => frame - scope.first)).toEqual([0, 10, 20, 30]);
  });

  test("cut strips reuse a full-size still", () => {
    const { captures } = planFrames(scene, { at: [45], cuts: true });
    expect(captures.filter(([frame]) => frame === 45)).toEqual([[45, 1]]);
  });

  test("rejects frames outside the video or clip", () => {
    expect(() => planFrames(video, { at: [-61], cuts: false })).toThrow(
      "--at -61 lies before the first frame, -60 from the end",
    );
    expect(() => planFrames(scene, { at: [30], scene: "credits", cuts: false })).toThrow(
      '--at 30 lies past the last frame of "credits", 29',
    );
  });

  test.each([
    ["50--20", "--range 50--20 ends before it starts: 50-40"],
    ["20--100", "--range 20--100 ends before the first frame, -60 from the end"],
    ["0-4294967295", "--range 0-4294967295 ends after the last frame, 59"],
  ])("checks %s before listing any frames", (value, message) => {
    expect(() => planFrames(video, { range: range(value, 4294967296), cuts: false })).toThrow(
      message,
    );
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
});
