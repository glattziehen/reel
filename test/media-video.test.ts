import fs from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { hostname } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, test } from "vitest";
import type { Finding } from "../src/checks/findings.ts";
import { parseTrim, sourceFrameAt, sourceTime, type Trim } from "../src/runtime/frames.ts";
import {
  captureAll,
  captureSequence,
  colourVideo,
  decodedFrames,
  nearest,
  renderJson,
  rows,
  WHITE,
} from "./media.ts";
import { fixtureProject, linkModules, pixel, project, reelIn, withWorkers } from "./reel.ts";

/**
 * Captures every frame of the 320×180 project at `root`, whose `<video>`
 * of `file` fills the stage on a white background, and compares the centre
 * pixel with FFmpeg's decoded frames: the source frame each capture shows
 * (-1 for white), the one FFmpeg's timestamps say it should, and the
 * colour error.
 */
async function compareFrames(
  root: string,
  file: string,
  video: { start: number; end: number; trim: Trim; fps: number },
): Promise<{ shown: number[]; expected: number[]; errors: number[] }> {
  const { frames } = await captureAll(root, 2);
  const reference = await decodedFrames(join(root, file), 32, 18);
  const centre = (await rows(frames, 320, 90)).map((row): [number, number, number] => [
    row[480]!,
    row[481]!,
    row[482]!,
  ]);
  const window = { first: video.start, end: video.end };
  const expected = centre.map((_, n) => {
    const s = sourceTime(n, video.start, window, video.trim, video.fps);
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

  test("plays from the clip's first frame at the fragment's start, inside the clip's window, until the fragment's end", () => {
    const window = { first: 3, end: 10 };
    const trim = { offset: 1, end: 1.5, speed: 1, hold: false };
    expect(sourceTime(2, 3, window, trim, 10)).toBeUndefined();
    expect(sourceTime(3, 3, window, trim, 10)).toBe(1);
    expect(sourceTime(5, 3, window, trim, 10)).toBeCloseTo(1.2, 12);
    expect(sourceTime(8, 3, window, trim, 10)).toBeUndefined();
    expect(sourceTime(9, 3, window, { offset: 1, speed: 1, hold: false }, 10)).toBeCloseTo(1.6, 12);
    expect(sourceTime(10, 3, window, { offset: 1, speed: 1, hold: false }, 10)).toBeUndefined();
  });
});

describe("media fragments", () => {
  test("read a start, an optional end, clock times and npt:, and nothing else", () => {
    expect(parseTrim("")).toEqual({ offset: 0 });
    expect(parseTrim("#t=4")).toEqual({ offset: 4 });
    expect(parseTrim("#t=.37")).toEqual({ offset: 0.37 });
    expect(parseTrim("#t=4,9")).toEqual({ offset: 4, end: 9 });
    expect(parseTrim("#t=,9")).toEqual({ offset: 0, end: 9 });
    expect(parseTrim("#t=npt:1:02.5")).toEqual({ offset: 62.5 });
    for (const bad of ["#t=", "#t=,", "#t=soon", "#t=9,4", "#t=1:75"]) {
      expect(parseTrim(bad), bad).toBeUndefined();
    }
  });
});

describe("video", () => {
  let root: string;

  beforeAll(async () => {
    root = await fixtureProject("video");
    // Variable frame rate: 30 fps, a 0.1 s gap after frame 20, then 25 fps;
    // timestamps start at 1.5 s, as in a cut from a longer recording.
    await colourVideo(join(root, "src/vfr.mp4"), {
      frames: 50,
      size: "64x36",
      pts: "if(lt(N,20),N/30,if(lt(N,30),N/30+0.1,20/30+0.1+10/30+(N-30)/25))",
      startTime: 1.5,
    });
  });

  test("each frame shows the source frame FFmpeg decodes for its time, and nothing outside its clip", async () => {
    // The footage clip starts on frame 5, the clip around the <video> 3 frames later.
    const { shown, expected, errors } = await compareFrames(root, "src/vfr.mp4", {
      start: 8,
      end: 30,
      trim: { offset: 0.45, speed: 1, hold: false },
      fps: 10,
    });

    expect(shown).toEqual(expected);
    expect(expected.slice(0, 8).every((index) => index === -1)).toBe(true);
    expect(expected.filter((index) => index >= 0).length).toBeGreaterThanOrEqual(12);
    expect(expected.at(-1)).toBe(-1);
    expect(Math.max(...errors)).toBeLessThanOrEqual(4);
  });

  test("a 60 fps recording in a 30 fps video rendered at 60 shows every one of its frames", async () => {
    const fast = await project({
      "src/video.tsx": `import { Clip, Reel } from "reel";
import clip from "./fast.mp4";

export default function Video() {
  return (
    <Reel width={64} height={36} fps={30}>
      <Clip frames={30}>
        <video src={clip} muted style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
      </Clip>
    </Reel>
  );
}
`,
    });
    await linkModules(fast);
    await colourVideo(join(fast, "src/fast.mp4"), { frames: 60, size: "64x36", pts: "N/60" });

    const { code } = await renderJson(fast, "--fps", "60");

    expect(code).toBe(0);
    const [source, rendered] = await Promise.all([
      decodedFrames(join(fast, "src/fast.mp4"), 32, 18),
      decodedFrames(join(fast, "out.mp4"), 32, 18),
    ]);
    const shown = rendered.colours.map((rgb) => nearest(rgb, source.colours));
    expect(shown.map((one) => one.index)).toEqual(Array.from({ length: 60 }, (_, i) => i));
    expect(Math.max(...shown.map((one) => one.error))).toBeLessThanOrEqual(12);
  });

  test("footage that starts on a whole frame shows from it at a rate that is no multiple of the fps", async () => {
    const late = await project({
      "src/video.tsx": `import { Clip, Reel } from "reel";
import clip from "./fast.mp4";

export default function Video() {
  return (
    <Reel width={64} height={36} fps={30} frames={30}>
      <Clip start={15} frames={15}>
        <video src={clip} muted style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
      </Clip>
    </Reel>
  );
}
`,
    });
    await linkModules(late);
    await colourVideo(join(late, "src/fast.mp4"), { frames: 60, size: "64x36", pts: "N/60" });

    // At 44 fps, MP4 frame 22 shows video frame 15 exactly: the footage's first frame.
    const { code, json } = await renderJson(late, "--fps", "44");

    expect(code).toBe(0);
    expect(json.findings).toEqual([]);
    const [source, rendered] = await Promise.all([
      decodedFrames(join(late, "src/fast.mp4"), 32, 18),
      decodedFrames(join(late, "out.mp4"), 32, 18),
    ]);
    expect(nearest(rendered.colours[22]!, source.colours).index).toBe(0);
  });

  test("a VP9 WebM at 29.97 fps in public/, with a fragment's in-point, shows FFmpeg's frame at each frame", async () => {
    const webm = await fixtureProject("video-public");
    await mkdir(join(webm, "public"));
    await colourVideo(join(webm, "public/clip.webm"), {
      frames: 51,
      size: "64x36",
      pts: "N*1001/30000",
      codec: "vp9",
    });

    const { shown, expected, errors } = await compareFrames(webm, "public/clip.webm", {
      start: 0,
      end: 24,
      trim: { offset: 0.37, speed: 1, hold: false },
      fps: 24,
    });

    expect(shown).toEqual(expected);
    expect(expected.every((index) => index >= 0)).toBe(true);
    expect(Math.max(...errors)).toBeLessThanOrEqual(6);
  });

  test("an AVI whose B-frames have no packet timestamps shows FFmpeg's decoded frame at each frame", async () => {
    const avi = await fixtureProject("video-avi");
    await mkdir(join(avi, "public"));
    await colourVideo(join(avi, "public/clip.avi"), {
      frames: 20,
      size: "64x36",
      pts: "N/10",
      codec: "mpeg4",
    });

    const { shown, expected, errors } = await compareFrames(avi, "public/clip.avi", {
      start: 0,
      end: 20,
      trim: { offset: 0, speed: 1, hold: false },
      fps: 10,
    });

    expect(shown).toEqual(expected);
    // FFmpeg times the first frame 0.1 s in (the B-frame delay); every frame after it shows.
    expect(expected.slice(1)).toEqual(Array.from({ length: 19 }, (_, i) => i));
    expect(Math.max(...errors)).toBeLessThanOrEqual(6);
  });

  test("a frame is the same whichever frames were captured before it", async () => {
    const frames = [22, 9, 2, 13, 9, 22];

    const captured = await captureSequence(root, frames);

    expect(captured[1]!.equals(captured[4]!)).toBe(true);
    expect(captured[0]!.equals(captured[5]!)).toBe(true);
    const [straight] = await captureSequence(root, [13]);
    expect(straight!.equals(captured[3]!)).toBe(true);
  });

  test("keeps the <video>'s own box, object-fit, border radius and a transform from the frame", async () => {
    const styled = await fixtureProject("video-styled");
    await colourVideo(join(styled, "src/wide.mp4"), { frames: 10, size: "64x32", pts: "N/10" });

    const [frame] = await captureSequence(styled, [5]);

    const colour = await pixel(frame!, 120, 70);
    expect(colour).not.toEqual(WHITE);
    // object-fit: cover fills the square box from a 2:1 source; contain would leave white bars.
    expect(nearest(await pixel(frame!, 120, 24), [colour]).error).toBeLessThanOrEqual(4);
    // Outside the circle and outside the moved box.
    expect(await pixel(frame!, 73, 23)).toEqual(WHITE);
    expect(await pixel(frame!, 60, 70)).toEqual(WHITE);
  });

  test("reel frames extracts only the source frames its frames show", async () => {
    const fresh = await fixtureProject("video");
    await colourVideo(join(fresh, "src/vfr.mp4"), { frames: 50, size: "64x36", pts: "N/30" });

    const run = await reelIn(fresh, "frames", "--at", "10", "--json");

    expect(run.code, run.stdout).toBe(0);
    const cache = join(fresh, ".reel/cache/video");
    const [hash] = (await readdir(cache)).filter((name) => name !== "keys");
    const extracted = (await readdir(join(cache, hash!))).filter((name) => name.endsWith(".jpg"));
    // Frame 10 is 0.2 s into the clip, from 0.45 s: source frame 19 of 30 fps.
    expect(extracted).toEqual(["19.jpg"]);
  });

  test("a file being written fails only the commands whose frames show it, at its line", async () => {
    const fresh = await fixtureProject("video-scoped");
    await colourVideo(join(fresh, "src/clean.mp4"), { frames: 10, size: "64x36", pts: "N/30" });
    await colourVideo(join(fresh, "src/whole.mp4"), {
      frames: 10,
      size: "64x36",
      pts: "N/30",
      clicks: [0.1],
    });
    // An MP4 being written has no index yet: it sits at the end of the file.
    const whole = await readFile(join(fresh, "src/whole.mp4"));
    await writeFile(join(fresh, "src/partial.mp4"), whole.subarray(0, whole.length / 2));

    const clean = ["--scene", "clean", "--json"];
    const commands = [
      ["frames", ...clean],
      ["frames", "--at", "5", "--json"],
      ["check", ...clean, ...withWorkers([])],
      ["check", "--at", "5", "--json", ...withWorkers([])],
      ["check", "--range", "0-9", "--json", ...withWorkers([])],
      ["render", "-o", "clean.mp4", ...clean, ...withWorkers([])],
      ["audio", ...clean],
      ["inspect", "--at", "5", "--json"],
    ];
    for (const args of commands) {
      const run = await reelIn(fresh, ...args);
      expect(run.code, `${args.join(" ")}: ${run.stdout}${run.stderr}`).toBe(0);
      const findings = JSON.parse(run.stdout).findings as Finding[];
      expect(findings.filter((one) => one.message.includes("partial.mp4"))).toEqual([]);
    }
    const shown = await reelIn(fresh, "frames", "--scene", "partial", "--json");

    expect(shown.code).toBe(1);
    expect(JSON.parse(shown.stdout)).toEqual(
      expect.objectContaining({
        frames: expect.any(Array),
        findings: [
          expect.objectContaining({
            code: "media_unreadable",
            file: "src/video.tsx",
            line: 15,
            message: expect.stringContaining("src/partial.mp4 cannot be decoded"),
          }),
        ],
      }),
    );
  });

  test("extracts once: concurrent renders share the cache, clean up after a crash, and a warm run writes nothing", async () => {
    const cache = join(root, ".reel/cache/video");
    const [hash] = (await readdir(cache)).filter((name) => name !== "keys");
    const source = join(cache, hash!);
    await mkdir(join(source, "tmp-999999999-dead"));
    await writeFile(join(source, "lock"), JSON.stringify({ host: hostname(), pid: 999999999 }));
    const before = await stat(join(source, "20.jpg"));

    const [first, second] = await Promise.all([
      reelIn(root, "render", "-o", "first.mp4", "--workers", "1", "--json"),
      reelIn(root, "render", "-o", "second.mp4", "--workers", "1", "--json"),
    ]);

    expect(first.code, first.stdout).toBe(0);
    expect(second.code, second.stdout).toBe(0);
    const entries = await readdir(source);
    expect(entries.filter((name) => name.startsWith("tmp-") || name === "lock")).toEqual([]);
    expect((await stat(join(source, "20.jpg"))).mtimeMs).toBe(before.mtimeMs);
  });
});

describe("video swap", () => {
  test("a video with no frame to show is hidden at its source's size, and the page never loads the file", async () => {
    const root = await fixtureProject("video-hold");
    await colourVideo(join(root, "src/clip.mp4"), { frames: 10, size: "64x36", pts: "N/10" });

    // The first run hashes the file for the cache key; only the second shows what the page reads.
    await captureSequence(root, [0]);
    const { result, read } = await withReadLog(() => captureSequence(root, [0]));

    expect(await pixel(result[0]!, 5, 5)).toEqual(WHITE);
    // The marker follows a 64 px wide box, not the 300 px of a video without metadata.
    expect(await pixel(result[0]!, 68, 5)).toEqual([255, 0, 0]);
    expect(read.filter((path) => path.endsWith("clip.mp4"))).toEqual([]);
  });

  test("keeps selectors that match src working, and reports styles that keep a video visible without a frame or hide its frames", async () => {
    const root = await fixtureProject("video-layered");
    await colourVideo(join(root, "src/clip.mp4"), { frames: 10, size: "64x36", pts: "N/10" });

    const { frames, findings } = await captureAll(root, 1);

    expect(await pixel(frames[0]!, 70, 70)).not.toEqual(WHITE);
    expect(await pixel(frames[0]!, 23, 23)).toEqual(WHITE);
    expect(findings).toEqual([
      expect.objectContaining({
        code: "runtime_error",
        file: "src/video.tsx",
        line: 11,
        message: expect.stringContaining("keep it visible where it has no frame"),
      }),
      expect.objectContaining({
        code: "runtime_error",
        file: "src/video.tsx",
        line: 12,
        message: expect.stringContaining("set content, which hides the frames"),
      }),
    ]);
  });
});
