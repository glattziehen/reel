import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { captureAll, captureSequence, mismatches, renderJson } from "./capture.ts";
import { fixture, pixel, probe, project, reel, solidPng } from "./reel.ts";

const twoChapters = fixture("two-chapters");

describe("a two-chapter project", () => {
  // Root: intro (2 s), then outro (2.5 s: title 1 s + logo 1.5 s) overlapping it by 0.5 s.
  test("renders whole and per chapter at the same pixels outside the overlap window", async () => {
    const whole = await captureAll(twoChapters);
    const intro = await captureAll(join(twoChapters, "chapters/01-intro"));
    const outro = await captureAll(join(twoChapters, "chapters/02-outro"));

    // 10 fps: the outro starts at frame 15; frames 15-19 are the crossfade.
    expect(whole.frames).toHaveLength(40);
    expect(intro.frames).toHaveLength(20);
    expect(outro.frames).toHaveLength(25);
    expect(mismatches(whole.frames.slice(0, 15), intro.frames.slice(0, 15))).toEqual([]);
    expect(mismatches(whole.frames.slice(20), outro.frames.slice(5))).toEqual([]);
    // Inside the overlap both chapters show, so the frame matches neither alone.
    expect(whole.frames[17]!.equals(intro.frames[17]!)).toBe(false);
    expect(whole.frames[17]!.equals(outro.frames[2]!)).toBe(false);
    // The nested module's <img> and CSS background load from its own directory.
    expect(await pixel(whole.frames[25]!, 160, 70)).toEqual([255, 0, 0]);
    expect(await pixel(whole.frames[25]!, 160, 120)).toEqual([255, 255, 0]);
  });

  test("a frame does not depend on the seek path, in and out of the overlap window", async () => {
    const times = [3.2, 1.7, 0.3, 1.8, 2.6, 1.6, 3.9, 0, 1.5];

    const warm = await captureSequence(twoChapters, times);
    const cold = await Promise.all(
      times.map(async (t) => (await captureSequence(twoChapters, [t]))[0]!),
    );

    expect(mismatches(warm, cold)).toEqual([]);
  });

  test("the page describes every mount with its id, absolute start and end, duration and overlap", async () => {
    const whole = await captureAll(twoChapters, 1);
    const outro = await captureAll(join(twoChapters, "chapters/02-outro"), 1);

    expect(whole.pool.duration).toBe(4);
    const outroPath = "chapters/02-outro";
    expect(whole.pool.modules).toEqual([
      { id: "", parentId: null, path: "", start: 0, end: 4, duration: 4, overlap: 0 },
      {
        id: "chapters/01-intro",
        parentId: "",
        path: "chapters/01-intro",
        start: 0,
        end: 2,
        duration: 2,
        overlap: 0,
      },
      {
        id: outroPath,
        parentId: "",
        path: outroPath,
        start: 1.5,
        end: 4,
        duration: 2.5,
        overlap: 0.5,
      },
      {
        id: `${outroPath}/parts/title`,
        parentId: outroPath,
        path: `${outroPath}/parts/title`,
        start: 1.5,
        end: 2.5,
        duration: 1,
        overlap: 0,
      },
      {
        id: `${outroPath}/parts/logo`,
        parentId: outroPath,
        path: `${outroPath}/parts/logo`,
        start: 2.5,
        end: 4,
        duration: 1.5,
        overlap: 0,
      },
    ]);
    expect(outro.pool.modules.map(({ id, parentId, start }) => ({ id, parentId, start }))).toEqual([
      { id: outroPath, parentId: null, start: 0 },
      { id: `${outroPath}/parts/title`, parentId: outroPath, start: 0 },
      { id: `${outroPath}/parts/logo`, parentId: outroPath, start: 1 },
    ]);
  });

  test("reel render encodes the whole video and each chapter alone", async () => {
    const dir = await project({});
    const whole = join(dir, "whole.mp4");
    const chapter = join(dir, "chapter.mp4");

    const a = await reel("render", twoChapters, "-o", whole, "--workers", "2", "--json");
    const b = await reel(
      "render",
      join(twoChapters, "chapters/02-outro"),
      "-o",
      chapter,
      "--workers",
      "2",
      "--json",
    );

    expect(JSON.parse(a.stdout)).toMatchObject({ frames: 40, seconds: 4, findings: [] });
    expect(JSON.parse(b.stdout)).toMatchObject({ frames: 25, seconds: 2.5, findings: [] });
    expect((await probe(whole)).frames).toBe(40);
    expect((await probe(chapter)).frames).toBe(25);
  });
});

const leaf = (duration: number, color: string) => ({
  html: `<style>:host { background: ${color}; }</style>`,
  js: `export default { duration: ${duration}, build() {} };`,
});

/** A project whose root mounts `markup`, with leaf modules `a` (1 s, red) and `b` (2 s, blue). */
function tree(markup: string, files: Record<string, string> = {}) {
  const a = leaf(1, "#f00");
  const b = leaf(2, "#00f");
  return project({
    "scene.html": markup,
    "scene.js": "export default { build() {} };",
    "a/scene.html": a.html,
    "a/scene.js": a.js,
    "b/scene.html": b.html,
    "b/scene.js": b.js,
    ...files,
  });
}

describe("placement", () => {
  test("start overrides the slot, a scene outside a sequence starts at its start, and a parent ends with its last child", async () => {
    const dir = await tree(`<reel-sequence>
        <reel-scene src="a"></reel-scene>
        <reel-scene src="b" start="3"></reel-scene>
      </reel-sequence>
      <reel-scene src="a" start="0.5"></reel-scene>`);

    const { pool } = await captureAll(dir, 1);

    expect(pool.duration).toBe(5);
    expect(pool.modules.slice(1).map(({ id, path, start }) => [id, path, start])).toEqual([
      ["a", "a", 0],
      ["b", "b", 3],
      ["a#2", "a", 0.5],
    ]);
  });

  test("a module outside its window is hidden and not seeked", async () => {
    const dir = await tree(
      `<reel-sequence><reel-scene src="a"></reel-scene><reel-scene src="late"></reel-scene></reel-sequence>`,
      {
        "late/scene.html": "<style>:host { background: #0f0; }</style>",
        // Throws, failing the capture, if seeked outside its own [0, 1).
        "late/scene.js": `export default { duration: 1, build() {
          return { seek(t) { if (t < 0 || t >= 1) throw new Error("seeked at " + t); } };
        } };`,
      },
    );

    const [first, second] = await captureSequence(dir, [0.5, 1.5]);

    expect(await pixel(first!, 10, 10)).toEqual([255, 0, 0]);
    expect(await pixel(second!, 10, 10)).toEqual([0, 255, 0]);
  });

  test.each([24, 30, 60])(
    "at %i fps a cut falls exactly on its frame, on and off the grid",
    async (fps) => {
      // a lasts 2 frames, so b's window starts at 2 / fps.
      const dir = await tree(
        `<reel-sequence><reel-scene src="short"></reel-scene><reel-scene src="b"></reel-scene></reel-sequence>`,
        {
          "reel.json": JSON.stringify({ width: 320, height: 180, fps, shared: [] }),
          "short/scene.html": "<style>:host { background: #f00; }</style>",
          "short/scene.js": `export default { duration: 2 / ${fps}, build() {} };`,
        },
      );
      const cut = 2 / fps;
      const times = [1 / fps, cut - 1e-9, cut - 1e-12, cut, cut + 1e-12, cut + 1e-9, 3 / fps];

      const frames = await captureSequence(dir, times);

      const colours = await Promise.all(frames.map((frame) => pixel(frame, 10, 10)));
      const red = [255, 0, 0];
      const blue = [0, 0, 255];
      expect(colours).toEqual([red, red, red, blue, blue, blue, blue]);
    },
  );
});

describe("module fonts and assets", () => {
  test("a nested module's @font-face and <img> load relative to the module, alone and mounted", async () => {
    const font = await readFile(fixture("fonts/loma.otf"));
    const red = await solidPng([255, 0, 0]);
    const files = (family: string) => ({
      "scene.html": `<reel-sequence><reel-scene src="chapters/one"></reel-scene></reel-sequence>`,
      "scene.js": "export default { build() {} };",
      "chapters/one/scene.html": `<reel-scene src="inner"></reel-scene>`,
      "chapters/one/scene.js": "export default { build() {} };",
      "chapters/one/inner/scene.html": `<style>
          @font-face { font-family: "Inner Label"; src: url("fonts/label.otf"); }
          :host { background: #000; color: #fff; }
          p { margin: 0; font: 64px ${family}; }
          img { position: absolute; right: 0; top: 0; width: 20px; height: 20px; }
        </style><p>Wg</p><img src="images/red.png">`,
      "chapters/one/inner/scene.js": "export default { duration: 0.1, build() {} };",
      "chapters/one/inner/fonts/label.otf": font,
      "chapters/one/inner/images/red.png": red,
    });
    const withFont = await project(files(`"Inner Label", monospace`));
    const fallback = await project(files("monospace"));

    const [mounted] = await captureSequence(withFont, [0]);
    const [alone] = await captureSequence(join(withFont, "chapters/one/inner"), [0]);
    const [without] = await captureSequence(fallback, [0]);

    expect(mounted!.equals(without!)).toBe(false);
    expect(mounted!.equals(alone!)).toBe(true);
    expect(await pixel(mounted!, 310, 10)).toEqual([255, 0, 0]);
  });
});

describe("module errors name the module", () => {
  test("a missing child directory is missing_file in the parent's scene.html", async () => {
    const dir = await tree(
      `<reel-sequence><reel-scene src="a"></reel-scene><reel-scene src="gone"></reel-scene></reel-sequence>`,
    );

    const { code, json } = await renderJson(dir);

    expect(code).toBe(1);
    expect(json.findings).toEqual([
      expect.objectContaining({
        code: "missing_file",
        file: "scene.html",
        message: "module gone has no scene.html",
      }),
    ]);
  });

  test("a child without scene.js is missing_file naming the file", async () => {
    const dir = await tree(`<reel-scene src="c/d"></reel-scene>`, {
      "c/d/scene.html": "<p>no script</p>",
    });

    const { code, json } = await renderJson(dir);

    expect(code).toBe(1);
    expect(json.findings).toEqual([
      expect.objectContaining({
        code: "missing_file",
        file: "c/d/scene.js",
        message: "module c/d has no scene.js",
      }),
    ]);
  });

  test("modules that mount each other are module_cycle", async () => {
    const dir = await tree(`<reel-scene src="loop"></reel-scene>`, {
      "loop/scene.html": `<reel-scene src="../loop2"></reel-scene>`,
      "loop/scene.js": "export default { build() {} };",
      "loop2/scene.html": `<reel-scene src="/loop"></reel-scene>`,
      "loop2/scene.js": "export default { build() {} };",
    });

    const { code, json } = await renderJson(dir);

    expect(code).toBe(1);
    expect(json.findings).toEqual([
      expect.objectContaining({
        code: "module_cycle",
        file: "loop2/scene.html",
        message: "modules mount each other: (root) → loop → loop2 → loop",
      }),
    ]);
  });

  test.each([
    [`<reel-scene src="a" overlap="0.5"></reel-scene>`, "has an overlap but no scene before it"],
    [
      `<reel-sequence><reel-scene src="a"></reel-scene><reel-scene src="b" overlap="2"></reel-scene></reel-sequence>`,
      "overlaps 2 s, longer than the 1 s scene before it",
    ],
    [`<reel-scene src="a" start="soon"></reel-scene>`, `has start="soon"`],
    [
      `<reel-sequence><reel-scene src="a" /><reel-scene src="b" /></reel-sequence>`,
      "inside another <reel-scene>",
    ],
    [`<reel-scene src=".."></reel-scene>`, "does not name a module directory inside the project"],
  ])("invalid markup %s is module_markup_invalid", async (markup, message) => {
    const dir = await tree(markup);

    const { code, json } = await renderJson(dir);

    expect(code).toBe(1);
    expect(json.findings).toEqual([
      expect.objectContaining({
        code: "module_markup_invalid",
        file: "scene.html",
        message: expect.stringContaining(message),
      }),
    ]);
  });

  test("a module with neither duration nor children is scene_export_invalid", async () => {
    const dir = await tree(`<reel-scene src="nothing"></reel-scene>`, {
      "nothing/scene.html": "<p></p>",
      "nothing/scene.js": "export default { build() {} };",
    });

    const { code, json } = await renderJson(dir);

    expect(code).toBe(1);
    expect(json.findings).toEqual([
      expect.objectContaining({
        code: "scene_export_invalid",
        file: "nothing/scene.js",
        message: expect.stringContaining("module nothing: duration is missing"),
      }),
    ]);
  });

  test("a child's build that throws is runtime_error naming the child", async () => {
    const dir = await tree(`<reel-scene src="broken"></reel-scene>`, {
      "broken/scene.html": "<p></p>",
      "broken/scene.js": `export default { duration: 1, build() { throw new Error("no luck"); } };`,
    });

    const { code, json } = await renderJson(dir);

    expect(code).toBe(1);
    expect(json.findings).toEqual([
      expect.objectContaining({
        code: "runtime_error",
        file: "broken/scene.js",
        message: "module broken: build threw: no luck",
      }),
    ]);
  });

  test("render of a directory that is not a module exits 2", async () => {
    const dir = await tree("<p></p>", { "assets/notes.txt": "not a module" });

    const result = await reel("render", join(dir, "assets"), "--json");

    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout)).toEqual({
      error: expect.stringContaining("is not a module: it has no scene.html"),
    });
  });
});
