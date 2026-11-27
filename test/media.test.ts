import fs from "node:fs";
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { PassThrough } from "node:stream";
import { hostname } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, test } from "vitest";
import { decodeMono } from "../src/audio/decode.ts";
import { audioTracks } from "../src/media/clips.ts";
import { clipSourceTime, sourceFrameAt } from "../src/runtime/frames.ts";
import type { MediaInfo, ModuleInfo } from "../src/runtime/index.ts";
import { clickTrack, writeWav } from "./audio.ts";
import { captureAll, captureSequence, renderJson, rows } from "./capture.ts";
import { colourVideo, decodedFrames, gif, nearest, onsets } from "./media.ts";
import { pixel, project, reel, solidPng } from "./reel.ts";

const WHITE: [number, number, number] = [255, 255, 255];

/**
 * Captures every frame of the 320×180 module in `dir`, whose clip of `file`
 * fills the stage on a white background, and compares the centre pixel
 * with FFmpeg's decoded frames: the frame index each capture shows (-1 for
 * white), the one FFmpeg's timestamps say it should, and the colour error.
 */
async function compareFrames(
  dir: string,
  file: string,
  clip: { moduleFrame: number; start: number; offset: number; fps: number },
): Promise<{ shown: number[]; expected: number[]; errors: number[] }> {
  const { frames } = await captureAll(dir, 2);
  const reference = await decodedFrames(join(dir, file), 32, 18);
  const centre = (await rows(frames, 320, 90)).map((row): [number, number, number] => [
    row[480]!,
    row[481]!,
    row[482]!,
  ]);
  const expected = centre.map((_, n) => {
    const s = clipSourceTime(n - clip.moduleFrame, clip.start, clip.offset, clip.fps);
    return s === undefined ? -1 : sourceFrameAt(reference.times, reference.end, s);
  });
  const shown = centre.map((rgb) =>
    rgb.every((value, i) => value === WHITE[i]) ? -1 : nearest(rgb, reference.colours).index,
  );
  const errors = centre.flatMap((rgb, n) =>
    expected[n]! >= 0 ? [nearest(rgb, [reference.colours[expected[n]!]!]).error] : [],
  );
  return { shown, expected, errors };
}

/** Runs `work` and returns, with its result, the paths the server opened for reading. */
async function withReadLog<T>(work: () => Promise<T>): Promise<{ result: T; read: string[] }> {
  const original = fs.createReadStream;
  const read: string[] = [];
  fs.createReadStream = ((path: string, ...rest: never[]) => {
    read.push(String(path));
    return original(path, ...rest);
  }) as typeof fs.createReadStream;
  syncBuiltinESMExports();
  try {
    return { result: await work(), read };
  } finally {
    fs.createReadStream = original;
    syncBuiltinESMExports();
  }
}

/** Runs `work` while the server's reads of files matching `pattern` take 300 ms longer. */
async function withSlowReads<T>(pattern: RegExp, work: () => Promise<T>): Promise<T> {
  const original = fs.createReadStream;
  fs.createReadStream = ((path: string, ...rest: never[]) => {
    if (!pattern.test(String(path))) return original(path, ...rest);
    const delayed = new PassThrough();
    setTimeout(() => original(path, ...rest).pipe(delayed), 300);
    return delayed;
  }) as typeof fs.createReadStream;
  syncBuiltinESMExports();
  try {
    return await work();
  } finally {
    fs.createReadStream = original;
    syncBuiltinESMExports();
  }
}

describe("source frame arithmetic", () => {
  test("shows the last frame at or before the source time, nothing before the first or from the end", () => {
    const pts = [0.1, 0.2, 0.25, 0.4];
    expect(sourceFrameAt(pts, 0.5, 0.05)).toBe(-1);
    expect(sourceFrameAt(pts, 0.5, 0.1)).toBe(0);
    expect(sourceFrameAt(pts, 0.5, 0.2499999999)).toBe(2);
    expect(sourceFrameAt(pts, 0.5, 0.39)).toBe(2);
    expect(sourceFrameAt(pts, 0.5, 0.49)).toBe(3);
    expect(sourceFrameAt(pts, 0.5, 0.5)).toBe(-1);
  });

  test("starts a clip on the first frame at or after data-start, at data-offset", () => {
    expect(clipSourceTime(2, 0.25, 1, 10)).toBeUndefined();
    expect(clipSourceTime(3, 0.25, 1, 10)).toBe(1);
    expect(clipSourceTime(5, 0.25, 1, 10)).toBeCloseTo(1.2, 12);
  });

  test("places sound by module start and data-start, cuts it at the module's end, and shifts it by --range", () => {
    const modules: ModuleInfo[] = [
      { id: "", parentId: null, path: "", start: 0, end: 3, duration: 3, overlap: 0 },
      { id: "b", parentId: "", path: "b", start: 1, end: 2, duration: 1, overlap: 0 },
      { id: "b#2", parentId: "", path: "b", start: 2, end: 3, duration: 1, overlap: 0 },
    ];
    const tag = {
      kind: "audio" as const,
      src: "b/x.wav",
      start: 0.5,
      offset: 0,
      volume: 1,
      audio: true,
    };
    const media = [
      { ...tag, mount: "b" },
      { ...tag, mount: "b#2" },
    ] satisfies MediaInfo[];

    expect(
      audioTracks(media, modules, 10).map(({ at, from, duration }) => [at, from, duration]),
    ).toEqual([
      [1.5, 0, 0.5],
      [2.5, 0, 0.5],
    ]);
    expect(
      audioTracks(media, modules, 10, [1.7, 3]).map(({ at, from, duration }) => [
        at,
        from,
        duration,
      ]),
    ).toEqual([
      [0, expect.closeTo(0.2, 9), expect.closeTo(0.3, 9)],
      [expect.closeTo(0.8, 9), 0, 0.5],
    ]);
  });
});

describe("video", () => {
  let dir: string;

  beforeAll(async () => {
    // A blank chapter first, so the clip's module is hidden until 0.5 s and
    // capture seeks into it from hidden.
    dir = await project({
      "scene.html": `<style>:host { background: #fff; }</style>
        <reel-sequence><reel-scene src="blank"></reel-scene><reel-scene src="clip"></reel-scene></reel-sequence>`,
      "scene.js": "export default { build() {} };",
      "blank/scene.html": "",
      "blank/scene.js": "export default { duration: 0.5, build() {} };",
      "clip/scene.html": `<style>video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: fill; }</style>
        <video src="../media/vfr.mp4" data-start="0.3" data-offset="0.45"></video>`,
      "clip/scene.js": "export default { duration: 2.5, build() {} };",
    });
    await mkdir(join(dir, "media"));
    // Variable frame rate: 30 fps, a 0.1 s gap after frame 20, then 25 fps;
    // timestamps start at 1.5 s, as in a cut from a longer recording.
    await colourVideo(join(dir, "media/vfr.mp4"), {
      frames: 50,
      size: "64x36",
      pts: "if(lt(N,20),N/30,if(lt(N,30),N/30+0.1,20/30+0.1+10/30+(N-30)/25))",
      startTime: 1.5,
    });
  });

  test("each frame shows the source frame FFmpeg decodes for its time, and nothing outside the clip", async () => {
    // The clip module starts on frame 5; its clip on module frame 3.
    const { shown, expected, errors } = await compareFrames(dir, "media/vfr.mp4", {
      moduleFrame: 5,
      start: 0.3,
      offset: 0.45,
      fps: 10,
    });

    expect(shown).toEqual(expected);
    expect(expected.filter((index) => index >= 0).length).toBeGreaterThanOrEqual(12);
    expect(expected.at(-1)).toBe(-1);
    expect(Math.max(...errors)).toBeLessThanOrEqual(4);
  });

  test("a VP9 WebM at 29.97 fps with a non-zero in-point shows FFmpeg's frame at each time", async () => {
    const webm = await project({
      "reel.json": JSON.stringify({ width: 320, height: 180, fps: 24, shared: [] }),
      "scene.html": `<style>:host { background: #fff; }
        video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: fill; }</style>
        <video src="clip.webm" data-offset=".37"></video>`,
      "scene.js": "export default { duration: 1, build() {} };",
    });
    await colourVideo(join(webm, "clip.webm"), {
      frames: 51,
      size: "64x36",
      pts: "N*1001/30000",
      codec: "vp9",
    });

    const { shown, expected, errors } = await compareFrames(webm, "clip.webm", {
      moduleFrame: 0,
      start: 0,
      offset: 0.37,
      fps: 24,
    });

    expect(shown).toEqual(expected);
    expect(expected.every((index) => index >= 0)).toBe(true);
    expect(Math.max(...errors)).toBeLessThanOrEqual(6);
  });

  test("a frame is the same whichever frames were captured before it", async () => {
    const times = [2.2, 0.9, 0.2, 1.3, 0.9, 2.2];

    const captured = await captureSequence(dir, times);

    expect(captured[1]!.equals(captured[4]!)).toBe(true);
    expect(captured[0]!.equals(captured[5]!)).toBe(true);
    const [straight] = await captureSequence(dir, [1.3]);
    expect(straight!.equals(captured[3]!)).toBe(true);
  });

  test("keeps the <video>'s own box, object-fit, border radius and GSAP transform", async () => {
    const styled = await project({
      "scene.html": `<style>:host { background: #fff; }
        video { position: absolute; left: 20px; top: 20px; width: 100px; height: 100px;
          object-fit: cover; border-radius: 50%; }</style>
        <video src="wide.mp4"></video>`,
      "scene.js": `export default { duration: 1, build({ tl, q }) {
        tl.to(q("video"), { x: 100, duration: 1, ease: "none" });
      } };`,
    });
    await colourVideo(join(styled, "wide.mp4"), { frames: 10, size: "64x32", pts: "N/10" });

    const [frame] = await captureSequence(styled, [0.5]);

    const colour = await pixel(frame!, 120, 70);
    expect(colour).not.toEqual(WHITE);
    // object-fit: cover fills the square box from a 2:1 source; contain would leave white bars.
    expect(nearest(await pixel(frame!, 120, 24), [colour]).error).toBeLessThanOrEqual(4);
    // Outside the circle and outside the moved box.
    expect(await pixel(frame!, 73, 23)).toEqual(WHITE);
    expect(await pixel(frame!, 60, 70)).toEqual(WHITE);
  });

  test("extracts once: concurrent renders share the cache, clean up after a crash, and a warm run writes nothing", async () => {
    const cache = join(dir, ".reel/cache/video");
    const [hash] = (await readdir(cache)).filter((name) => name !== "keys");
    const source = join(cache, hash!);
    await mkdir(join(source, "tmp-999999999-dead"));
    await writeFile(join(source, "lock"), JSON.stringify({ host: hostname(), pid: 999999999 }));
    const before = await stat(join(source, "20.jpg"));

    const [first, second] = await Promise.all([
      renderJson(dir, "--workers", "1"),
      reel("render", dir, "-o", join(dir, "second.mp4"), "--workers", "1", "--json"),
    ]);

    expect(first.code).toBe(0);
    expect(second.code).toBe(0);
    const entries = await readdir(source);
    expect(entries.filter((name) => name.startsWith("tmp-") || name === "lock")).toEqual([]);
    expect((await stat(join(source, "20.jpg"))).mtimeMs).toBe(before.mtimeMs);
  });
});

describe("video swap", () => {
  test("a clip outside the rendered frames stays hidden at its source's size, and the page never loads the file", async () => {
    const dir = await project({
      "scene.html": `<style>:host { background: #fff; } i { display: block; width: 10px; height: 10px; background: #f00; }</style>
        <div style="display: flex; align-items: flex-start"><video src="clip.mp4" data-start="1"></video><i></i></div>`,
      "scene.js": "export default { duration: 0.5, build() {} };",
    });
    await colourVideo(join(dir, "clip.mp4"), { frames: 10, size: "64x36", pts: "N/10" });

    // The first run hashes the file for the cache key; only the second shows what the page reads.
    await captureSequence(dir, [0]);
    const { result, read } = await withReadLog(() => captureSequence(dir, [0]));

    expect(await pixel(result[0]!, 5, 5)).toEqual(WHITE);
    // The marker follows a 64 px wide box, not the 300 px of a video without metadata.
    expect(await pixel(result[0]!, 68, 5)).toEqual([255, 0, 0]);
    expect(read.filter((path) => path.endsWith("clip.mp4"))).toEqual([]);
  });

  test("keeps selectors that match src working, and reports styles that keep a video visible outside its clip", async () => {
    const dir = await project({
      "scene.html": `<style>:host { background: #fff; }
        video { position: absolute; top: 20px; width: 100px; height: 100px; object-fit: cover; }
        video[src] { border-radius: 50%; }
        @layer forced { .late { visibility: visible !important; } }</style>
        <video src="clip.mp4" style="left: 20px"></video>
        <video class="late" src="clip.mp4" data-start="1" style="left: 160px"></video>`,
      "scene.js": "export default { duration: 0.3, build() {} };",
    });
    await colourVideo(join(dir, "clip.mp4"), { frames: 10, size: "64x36", pts: "N/10" });

    const { frames, pool } = await captureAll(dir, 1);

    expect(await pixel(frames[0]!, 70, 70)).not.toEqual(WHITE);
    expect(await pixel(frames[0]!, 23, 23)).toEqual(WHITE);
    expect(pool.findings()).toEqual([
      expect.objectContaining({
        code: "runtime_error",
        file: "scene.html",
        message: expect.stringContaining("keep it visible outside its clip"),
      }),
    ]);
  });
});

describe("images", () => {
  test("an <img> and a CSS background are decoded before the first frame that shows them", async () => {
    const dir = await project({
      "scene.html": `<style>:host { background: #fff; }</style>
        <reel-sequence><reel-scene src="a"></reel-scene><reel-scene src="b"></reel-scene></reel-sequence>`,
      "scene.js": "export default { build() {} };",
      "a/scene.html": "",
      "a/scene.js": "export default { duration: 0.5, build() {} };",
      "b/scene.html": `<style>
          img { position: absolute; left: 0; top: 0; width: 160px; height: 180px; }
          .bg { position: absolute; left: 160px; top: 0; width: 160px; height: 180px;
            background: url("green.png") center / cover; display: none; }</style>
        <img src="red.png" alt=""><div class="bg"></div>`,
      "b/scene.js": `export default { duration: 1, build({ tl, q }) {
        tl.set(q(".bg"), { display: "block" }, 0.2);
      } };`,
      "b/red.png": await solidPng([255, 0, 0]),
      "b/green.png": await solidPng([0, 255, 0]),
    });

    const [straight, , again] = await withSlowReads(/\.png$/, () =>
      captureSequence(dir, [0.8, 0.1, 0.8]),
    );

    expect(await pixel(straight!, 80, 90)).toEqual([255, 0, 0]);
    expect(await pixel(straight!, 240, 90)).toEqual([0, 255, 0]);
    expect(again!.equals(straight!)).toBe(true);
  });

  test("a missing or undecodable image is a finding, and the render still finishes", async () => {
    const dir = await project({
      "scene.html": `<img src="gone.png" alt=""><img src="broken.png" alt="">
        <div style="background-image: url('nothing.png'); width: 10px; height: 10px"></div>`,
      "scene.js": "export default { duration: 0.3, build() {} };",
      "broken.png": "not a png",
    });

    const { code, json } = await renderJson(dir, "--workers", "2");

    expect(code).toBe(1);
    expect(json.findings).toHaveLength(3);
    expect(json.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "missing_file",
          file: "scene.html",
          message: expect.stringContaining("gone.png"),
        }),
        expect.objectContaining({
          code: "media_unreadable",
          file: "scene.html",
          message: expect.stringContaining("broken.png"),
        }),
        expect.objectContaining({
          code: "missing_file",
          file: "scene.html",
          message: expect.stringContaining("nothing.png"),
        }),
      ]),
    );
  });
});

describe("image checks", () => {
  test("finds broken candidates where the browser selected them, images from adopted sheets and async seeks, animated images and SVG references", async () => {
    const dir = await project({
      "scene.html": `<picture><source srcset="missing-a.png"><img alt=""></picture>
        <img loading="lazy" srcset="missing-b.png 1x" src="ok.png" alt="" style="position: absolute; top: 4000px">
        <div class="c" style="width: 10px; height: 10px"></div><div class="d" style="width: 10px; height: 10px"></div>
        <img src="spin.gif" alt=""><img src="still.gif" alt=""><img src="logo.svg" alt="">`,
      "scene.js": `export default { duration: 0.3, build({ root }) {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(\`.c { background-image: url("\${new URL("missing-c.png", import.meta.url)}"); }\`);
        root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
        const d = root.querySelector(".d");
        return { async seek(t) {
          await null;
          if (t > 0.05) d.style.backgroundImage = \`url("\${new URL("missing-d.png", import.meta.url)}")\`;
        } };
      } };`,
      "ok.png": await solidPng([0, 0, 255]),
      "photo.png": await solidPng([0, 255, 0]),
      "logo.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><image href="photo.png" width="8" height="8"/></svg>`,
    });
    await gif(join(dir, "spin.gif"), 3);
    await gif(join(dir, "still.gif"), 1);

    const { code, json } = await renderJson(dir, "--workers", "1");

    expect(code).toBe(1);
    const found = json.findings.map((finding) => [
      finding.code,
      finding.message.split(" ").slice(0, 3).join(" "),
    ]);
    expect(found.sort()).toEqual(
      [
        ["animated_image", "image spin.gif is"],
        ["image_external_resource", "SVG image logo.svg"],
        ["missing_file", "CSS image missing-c.png"],
        ["missing_file", "CSS image missing-d.png"],
        ["missing_file", "image missing-a.png does"],
        ["missing_file", "image missing-b.png does"],
      ].sort(),
    );
  });
});

describe("audio mix", () => {
  let dir: string;

  beforeAll(async () => {
    dir = await project({
      "scene.html": `<audio src="click.wav" data-start="0.25"></audio>
        <video src="talk.mov" data-start="0.2" data-offset="0.5" data-audio style="display: none"></video>
        <reel-sequence><reel-scene src="a"></reel-scene><reel-scene src="b"></reel-scene><reel-scene src="b"></reel-scene></reel-sequence>`,
      "scene.js": "export default { build() {} };",
      "a/scene.html": "",
      "a/scene.js": "export default { duration: 1, build() {} };",
      // A click at 0 and at 0.8 s into the file; the second lies past b's end.
      "b/scene.html": `<audio src="../clicks.wav" data-start="0.5" data-volume="0.5"></audio>`,
      "b/scene.js": "export default { duration: 1, build() {} };",
    });
    await writeWav(join(dir, "click.wav"), clickTrack({ bpm: 60, seconds: 0.5, offset: 0.1 }));
    await writeWav(join(dir, "clicks.wav"), clickTrack({ bpm: 75, seconds: 1.2 }));
    await colourVideo(join(dir, "talk.mov"), {
      frames: 30,
      size: "16x16",
      pts: "N/10",
      clicks: [1],
    });
  });

  const clicksIn = async (file: string) => onsets(await decodeMono(file, 48_000), 48_000, 0.05);

  test("places every track at its module's start plus data-start, cuts it at the module's end, and plays a twice-mounted module twice", async () => {
    const { code, json } = await renderJson(dir, "--workers", "2");

    expect(code).toBe(0);
    expect(json.findings).toEqual([]);
    const clicks = await clicksIn(join(dir, "out.mp4"));
    // click.wav at 0.25 + 0.1; talk.mov's click at 1 s, 0.5 s in, from 0.2 s;
    // clicks.wav at 1.5 and 2.5, its 0.8 s click cut by each mount's end.
    expect(clicks).toEqual([
      expect.closeTo(0.35, 2),
      expect.closeTo(0.7, 2),
      expect.closeTo(1.5, 2),
      expect.closeTo(2.5, 2),
    ]);
  });

  test("--range shifts and trims the mix with the frames", async () => {
    await reel(
      "render",
      dir,
      "-o",
      join(dir, "range.mp4"),
      "--range",
      "1.2,3",
      "--workers",
      "2",
      "--json",
    );

    expect(await clicksIn(join(dir, "range.mp4"))).toEqual([
      expect.closeTo(0.3, 2),
      expect.closeTo(1.3, 2),
    ]);
  });

  test("a module rendered alone plays its own audio from its own time 0", async () => {
    await reel("render", join(dir, "b"), "-o", join(dir, "b.mp4"), "--workers", "2", "--json");

    expect(await clicksIn(join(dir, "b.mp4"))).toEqual([expect.closeTo(0.5, 2)]);
  });

  test("a missing audio file and a video without sound are findings", async () => {
    const broken = await project({
      "scene.html": `<audio src="gone.wav"></audio><video src="mute.mp4" data-audio></video>`,
      "scene.js": "export default { duration: 0.5, build() {} };",
    });
    await colourVideo(join(broken, "mute.mp4"), { frames: 5, size: "16x16", pts: "N/10" });

    const { code, json } = await renderJson(broken, "--workers", "1");

    expect(code).toBe(1);
    expect(json.findings).toEqual([
      expect.objectContaining({
        code: "missing_file",
        message: expect.stringContaining("gone.wav"),
      }),
      expect.objectContaining({
        code: "media_unreadable",
        message: expect.stringContaining("mute.mp4 has no audio track"),
      }),
    ]);
  });
});

describe("audio sources", () => {
  test("a sound that starts after its file's start keeps its delay, whole and in a range, and an empty file is a finding", async () => {
    const dir = await project({
      "scene.html": `<video src="late.mov" data-audio style="display: none"></video><audio src="empty.wav"></audio>`,
      "scene.js": "export default { duration: 1, build() {} };",
    });
    await colourVideo(join(dir, "late.mov"), {
      frames: 10,
      size: "16x16",
      pts: "N/10",
      clicks: [0],
      audioDelay: 0.4,
    });
    await writeWav(join(dir, "empty.wav"), new Float32Array(0));

    const { json } = await renderJson(dir, "--workers", "1");
    await reel("render", dir, "-o", join(dir, "range.mp4"), "--range", "0.2,1", "--workers", "2");

    expect(json.findings).toEqual([
      expect.objectContaining({
        code: "media_unreadable",
        message: expect.stringContaining("empty.wav has no audio samples"),
      }),
    ]);
    const clicksIn = async (file: string) =>
      onsets(await decodeMono(join(dir, file), 48_000), 48_000, 0.05);
    expect(await clicksIn("out.mp4")).toEqual([expect.closeTo(0.4, 2)]);
    expect(await clicksIn("range.mp4")).toEqual([expect.closeTo(0.2, 2)]);
  });
});

describe("media attributes", () => {
  test("a data-start that is not a number ≥ 0 is module_markup_invalid", async () => {
    const dir = await project({
      "scene.html": `<audio src="x.wav" data-start="soon"></audio>`,
      "scene.js": "export default { duration: 0.5, build() {} };",
    });

    const { code, json } = await renderJson(dir, "--workers", "1");

    expect(code).toBe(1);
    expect(json.findings).toEqual([
      expect.objectContaining({ code: "module_markup_invalid", file: "scene.html" }),
    ]);
  });

  test("a <video> with <source> children but no src is module_markup_invalid", async () => {
    const dir = await project({
      "scene.html": `<video><source src="clip.mp4" type="video/mp4"></video>`,
      "scene.js": "export default { duration: 0.5, build() {} };",
    });

    const { code, json } = await renderJson(dir, "--workers", "1");

    expect(code).toBe(1);
    expect(json.findings).toEqual([
      expect.objectContaining({
        code: "module_markup_invalid",
        message: expect.stringContaining("no src"),
        fix: "put the file in the <video>'s src attribute and remove its <source> children",
      }),
    ]);
  });
});
