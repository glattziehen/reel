import { execFile } from "node:child_process";
import fs from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { hostname } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { promisify } from "node:util";
import { beforeAll, describe, expect, test } from "vitest";
import { decodeMono } from "../src/audio/decode.ts";
import type { Finding } from "../src/checks/findings.ts";
import {
  loopFrameAt,
  parseTrim,
  sourceFrameAt,
  sourceTime,
  type Trim,
} from "../src/runtime/frames.ts";
import { tempo } from "../src/render/audio.ts";
import { clickTrack, RATE, writeWav } from "./audio.ts";
import {
  captureAll,
  captureSequence,
  colourAnimation,
  colourVideo,
  decodedFrames,
  gappedClick,
  gif,
  nearest,
  onsets,
  renderJson,
  rows,
  solidGif,
} from "./media.ts";
import {
  audioOf,
  fixtureProject,
  linkModules,
  pixel,
  project,
  reelIn,
  solidPng,
  videoFrame,
  withWorkers,
} from "./reel.ts";

const run = promisify(execFile);

const WHITE: [number, number, number] = [255, 255, 255];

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

describe("media findings", () => {
  test("a <video> or <audio> that appears after boot, changes its src, muted or data-volume, or leaves the tree, is media_added_late at its line", async () => {
    const root = await fixtureProject("media-late");

    const { code, json } = await renderJson(root);

    expect(code).toBe(1);
    const late = (line: number, message: string) =>
      expect.objectContaining({
        code: "media_added_late",
        severity: "error",
        file: "src/video.tsx",
        line,
        message: expect.stringContaining(message),
        fix: expect.stringContaining("<Clip start={…} frames={…}>"),
      });
    expect(json.findings).toEqual(
      expect.arrayContaining([
        late(5, "appeared after the video mounted"),
        late(
          10,
          'changed its src, muted, data-volume, data-loudness, data-speed, loop or (on a <video>) data-hold after the video mounted, but plays on as at boot, with src="/a.wav"',
        ),
        late(
          15,
          "changed its src, muted, data-volume, data-loudness, data-speed, loop or (on a <video>) data-hold",
        ),
        late(
          20,
          "changed its src, muted, data-volume, data-loudness, data-speed, loop or (on a <video>) data-hold",
        ),
        late(25, "left the tree after the video mounted"),
      ]),
    );
    expect(json.findings.filter((finding) => finding.code === "media_added_late")).toHaveLength(5);
  });

  test("media present from boot are not media_added_late", async () => {
    const root = await fixtureProject("audio-mix");
    await writeAudioMix(root);

    const { code, json } = await renderJson(root);

    expect(code).toBe(0);
    expect(json.findings).toEqual([]);
  });

  test("a fragment that is not a time range is timeline_invalid at its line", async () => {
    const root = await fixtureProject("media-fragment");

    const { code, json } = await renderJson(root);

    expect(code).toBe(1);
    expect(json.findings).toEqual([
      expect.objectContaining({
        code: "timeline_invalid",
        file: "src/video.tsx",
        line: 7,
        message: expect.stringContaining("#t=soon"),
      }),
    ]);
  });

  test("a data-volume whose frames do not rise, a data-loudness that is no LUFS, and loop on a <video>, are timeline_invalid at their line", async () => {
    const [volume, loudness, loop] = await Promise.all([
      renderJson(await fixtureProject("media-volume")),
      renderJson(await fixtureProject("media-loudness")),
      renderJson(await fixtureProject("media-loop")),
    ]);

    expect(volume.code).toBe(1);
    expect(volume.json.findings).toEqual([
      expect.objectContaining({
        code: "timeline_invalid",
        file: "src/video.tsx",
        line: 8,
        message: expect.stringContaining('data-volume="0:1 15:1 10:0"'),
      }),
    ]);
    expect(loudness.code).toBe(1);
    expect(loudness.json.findings).toEqual([
      expect.objectContaining({
        code: "timeline_invalid",
        file: "src/video.tsx",
        line: 8,
        message: expect.stringContaining('data-loudness="loud"'),
      }),
    ]);
    expect(loop.code).toBe(1);
    expect(loop.json.findings).toEqual([
      expect.objectContaining({
        code: "timeline_invalid",
        file: "src/video.tsx",
        line: 8,
        message: expect.stringContaining("reel loops sound, not footage"),
      }),
    ]);
  });

  test("a <video> with <source> children and no src is timeline_invalid", async () => {
    const root = await fixtureProject("media-source");

    const { code, json } = await renderJson(root);

    expect(code).toBe(1);
    expect(json.findings).toEqual([
      expect.objectContaining({
        code: "timeline_invalid",
        fix: "put the file in the <video>'s src and remove its <source> children",
      }),
    ]);
  });
});

describe("images", () => {
  test("an <img> and a CSS background are decoded before the first frame that shows them", async () => {
    const root = await fixtureProject("images");
    await writeFile(join(root, "src/red.png"), await solidPng([255, 0, 0]));
    await writeFile(join(root, "src/green.png"), await solidPng([0, 255, 0]));

    const [straight, , again] = await withSlowReads(/\.png$/, () =>
      captureSequence(root, [13, 6, 13]),
    );

    expect(await pixel(straight!, 80, 90)).toEqual([255, 0, 0]);
    expect(await pixel(straight!, 240, 90)).toEqual([0, 255, 0]);
    expect(again!.equals(straight!)).toBe(true);
  });

  test("a missing or undecodable image is a finding at its line, and the render still finishes", async () => {
    const root = await fixtureProject("images-broken");

    const { code, json } = await renderJson(root);

    expect(code).toBe(1);
    const at = (line: number) => ({ file: "src/video.tsx", line, clip: "card" });
    expect(json.findings).toHaveLength(3);
    expect(json.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "missing_file",
          ...at(7),
          message: expect.stringContaining("gone.png"),
        }),
        expect.objectContaining({
          code: "media_unreadable",
          ...at(8),
          message: expect.stringContaining("broken.png"),
        }),
        expect.objectContaining({
          code: "missing_file",
          ...at(9),
          message: expect.stringContaining("nothing.png"),
        }),
      ]),
    );
  });

  test("finds broken candidates where the browser selected them, images from adopted sheets, later frames and unquoted custom properties, animated SVGs and CSS images and SVG references, inlined ones too", async () => {
    const root = await fixtureProject("image-checks");
    await writeFile(join(root, "public/ok.png"), await solidPng([0, 0, 255]));
    await gif(join(root, "public/spin.gif"), 3);
    await gif(join(root, "public/still.gif"), 1);
    const pulse = await readFile(join(root, "public/pulse.svg"), "utf8");
    await writeFile(join(root, "public/pulse16.svg"), Buffer.from(`\ufeff${pulse}`, "utf16le"));

    const { code, json } = await renderJson(root, "--workers", "1");

    expect(code).toBe(1);
    const found = json.findings.map((finding) => [
      finding.code,
      finding.message.split(" ").slice(0, 3).join(" "),
    ]);
    expect(found.sort()).toEqual(
      [
        ["animated_image", "CSS image spin.gif"],
        ["animated_image", "CSS image pulse.svg"],
        ["animated_image", "image pulse16.svg is"],
        ["image_external_resource", "SVG image logo.svg"],
        ["image_external_resource", "SVG image inlined"],
        ["missing_file", "CSS image missing-c.png"],
        ["missing_file", "CSS image missing-d.png"],
        ["missing_file", "CSS image missing-e.png"],
        ["missing_file", "image missing-a.png does"],
        ["missing_file", "image missing-b.png does"],
      ].sort(),
    );
  });
});

/** The audio-mix fixture's sound files. */
async function writeAudioMix(root: string): Promise<void> {
  await writeWav(join(root, "src/click.wav"), clickTrack({ bpm: 60, seconds: 0.5, offset: 0.1 }));
  await writeWav(join(root, "src/clicks.wav"), clickTrack({ bpm: 75, seconds: 1.2 }));
  await mkdir(join(root, "public"), { recursive: true });
  await gappedClick(join(root, "public/gap.mkv"));
  await colourVideo(join(root, "src/talk.mov"), {
    frames: 30,
    size: "16x16",
    pts: "N/10",
    clicks: [1],
  });
}

const clicksIn = async (file: string) => onsets(await decodeMono(file, 48_000), 48_000, 0.05);

describe("animated images", () => {
  const RED: [number, number, number] = [255, 0, 0];
  const LIME: [number, number, number] = [0, 255, 0];
  const BLUE: [number, number, number] = [0, 0, 255];
  const YELLOW: [number, number, number] = [255, 255, 0];
  const BLACK: [number, number, number] = [0, 0, 0];
  const SPIN = [
    { rgb: RED, delay: 10 },
    { rgb: LIME, delay: 20 },
    { rgb: BLUE, delay: 30 },
    { rgb: YELLOW, delay: 40 },
  ];
  let root: string;

  beforeAll(async () => {
    root = await fixtureProject("animated-image");
    await mkdir(join(root, "public"));
    await writeFile(join(root, "public/spin.gif"), solidGif(8, 8, SPIN));
    await writeFile(
      join(root, "public/blink.gif"),
      solidGif(8, 8, [
        { rgb: RED, delay: 1 },
        { rgb: LIME, delay: 20 },
      ]),
    );
    await Promise.all(
      ["apng", "webp", "avif"].map((format) =>
        colourAnimation(join(root, `public/spin.${format}`)),
      ),
    );
    // An AVIF sequence may name avis only among its compatible brands, after a major brand of mif1.
    const avif = await readFile(join(root, "public/spin.avif"));
    avif.write("mif1", 8, "latin1");
    await writeFile(join(root, "public/spin.avif"), avif);
  });

  test("loop, or play once and hold, from their clip's first frame, each frame shown for its delay", () => {
    const pts = [0, 0.1, 0.3, 0.6];
    const at = (frame: number, hold: boolean) => loopFrameAt(pts, 1, frame / 10, hold);

    expect([0, 1, 2, 3, 5, 6, 9, 10, 13, 29].map((frame) => at(frame, false))).toEqual([
      0, 1, 1, 2, 2, 3, 3, 0, 2, 3,
    ]);
    expect([0, 9, 10, 25].map((frame) => at(frame, true))).toEqual([0, 3, 3, 3]);
  });

  test("a rendered <img> shows the GIF, APNG, WebP or AVIF frame for each video frame, with no animated_image", async () => {
    const { code, json } = await renderJson(root);

    expect(code).toBe(0);
    expect(json.findings).toEqual([]);
    const out = join(root, "out.mp4");
    // Frame of the loop in tenths of a second: red 0, lime 1–2, blue 3–5, yellow 6–9.
    const spin = (tenth: number) => SPIN[[0, 1, 1, 2, 2, 2, 3, 3, 3, 3][tenth % 10]!]!.rgb;
    const frames = [0, 1, 2, 3, 5, 6, 9, 10, 12, 16, 20, 29];
    const shown = await Promise.all(
      frames.map(async (frame) => {
        const png = await videoFrame(out, frame);
        return Promise.all(
          [
            [80, 45],
            [240, 45],
            [80, 135],
            [186, 135],
            [239, 135],
            [292, 135],
          ].map(([x, y]) => pixel(png, x!, y!)),
        );
      }),
    );

    const colours = [RED, LIME, BLUE, YELLOW, BLACK];
    expect(
      shown.map((pixels) => pixels.map((rgb) => colours[nearest(rgb, colours).index])),
    ).toEqual(
      frames.map((frame) => [
        spin(frame),
        frame < 5 ? BLACK : frame - 5 >= 10 ? YELLOW : spin(frame - 5),
        // blink.gif's 0.01 s red shows for 0.1 s: a 0.3 s loop.
        frame % 3 === 0 ? RED : LIME,
        ...Array(3).fill([RED, LIME, BLUE, YELLOW][frame % 4]),
      ]),
    );
  });

  test("reel check finds no animated_image, and the stepped frames are the same on every seek path", async () => {
    const result = await reelIn(root, "check", ...withWorkers(["--json"]));
    const codes = (JSON.parse(result.stdout).findings as Finding[]).map((one) => one.code);

    expect(result.code, result.stdout).toBe(0);
    expect(codes).not.toContain("animated_image");
    expect(codes).not.toContain("nondeterministic_frame");
  });

  test("an <img> that switches files shows the new one's frame, a <picture> the candidate the browser picked, and a 2x candidate keeps its size, also when it changes density", async () => {
    // Each file holds its first colour for 1 s: frames 4 and 5 show frame 0 of each.
    const switching = await fixtureProject("animated-image-switch");
    const a = [
      { rgb: RED, delay: 100 },
      { rgb: LIME, delay: 100 },
    ];
    const b = [
      { rgb: BLUE, delay: 100 },
      { rgb: YELLOW, delay: 100 },
    ];
    await mkdir(join(switching, "public"));
    await writeFile(join(switching, "public/a.gif"), solidGif(8, 8, a));
    await writeFile(join(switching, "public/b.gif"), solidGif(8, 8, b));
    await writeFile(join(switching, "public/b2x.gif"), solidGif(16, 16, b));

    const { code } = await renderJson(switching, "--workers", "1");

    expect(code).toBe(0);
    const colours = [RED, LIME, BLUE, YELLOW, BLACK];
    const shown = await Promise.all(
      [0, 4, 5].map(async (frame) => {
        const png = await videoFrame(join(switching, "out.mp4"), frame);
        const points = [
          [16, 18],
          [48, 18],
          [68, 4],
          [76, 12],
          [76, 30],
        ];
        const pixels = await Promise.all(points.map(([x, y]) => pixel(png, x!, y!)));
        return pixels.map((rgb) => colours[nearest(rgb, colours).index]);
      }),
    );
    // The last: the same file at 1x until frame 5, then at 2x, half the size.
    expect(shown).toEqual([
      [RED, BLUE, BLUE, BLACK, BLUE],
      [RED, BLUE, BLUE, BLACK, BLUE],
      [BLUE, BLUE, BLUE, BLACK, BLACK],
    ]);
  });

  test("a layered content: … !important that takes the swap's frames away on a later frame is a runtime_error at its line", async () => {
    const layered = await fixtureProject("animated-image-layered");
    await mkdir(join(layered, "public"));
    const frames = [
      { rgb: RED, delay: 10 },
      { rgb: LIME, delay: 10 },
    ];
    await writeFile(join(layered, "public/a.gif"), solidGif(8, 8, frames));

    // Reached by seeking through the frames before it, and directly.
    const [sequential, direct] = await Promise.all([
      renderJson(layered),
      reelIn(layered, "frames", ...withWorkers(["--at", "7", "--json"])),
    ]);

    const runtimeError = expect.objectContaining({
      code: "runtime_error",
      file: "src/video.tsx",
      line: 10,
      message: expect.stringContaining("its styles set content"),
    });
    expect(sequential.json.findings).toEqual([runtimeError]);
    expect(JSON.parse(direct.stdout).findings).toEqual([runtimeError]);
  });
});

describe("audio mix", () => {
  let root: string;

  beforeAll(async () => {
    root = await fixtureProject("audio-mix");
    await writeAudioMix(root);
  });

  test("starts each sound on its clip's first frame at its fragment's start, cuts it where its clip stops showing or the fragment ends, and leaves muted video out", async () => {
    const { code } = await renderJson(root);

    expect(code).toBe(0);
    // clicks.wav from 0.7 s: its 0.8 s click at 0.1; click.wav from frame 5
    // (0.25 s), its click 0.1 s in; talk.mov from frame 4 (0.2 s), 0.5 s in,
    // its click at 1 s; clicks.wav from frames 30 and 50, each cut at its
    // clip's end before the 0.8 s click; gap.mkv from frame 40 (2 s), its
    // click 0.84 s in, after the gap in its timestamps.
    expect(await clicksIn(join(root, "out.mp4"))).toEqual([
      expect.closeTo(0.1, 2),
      expect.closeTo(0.35, 2),
      expect.closeTo(0.7, 2),
      expect.closeTo(1.5, 2),
      expect.closeTo(2.5, 2),
      expect.closeTo(2.84, 2),
    ]);
  });

  test("a render at twice the fps carries the same sound and lasts as long", async () => {
    const [at20, at40] = await Promise.all([
      reelIn(root, "render", "-o", "at20.mp4", ...withWorkers([])),
      reelIn(root, "render", "-o", "at40.mp4", "--fps", "40", ...withWorkers([])),
    ]);

    expect(at20.code, at20.stderr).toBe(0);
    expect(at40.code, at40.stderr).toBe(0);
    const [a, b] = await Promise.all([
      audioOf(join(root, "at20.mp4")),
      audioOf(join(root, "at40.mp4")),
    ]);
    expect(b).toEqual(a);
  });

  test.each(["mp4", "mkv"])(
    "joins 10-bit AV1 segments at 60 fps with the same audio as H.264 in %s",
    async (extension) => {
      const { stdout: encoders } = await run("ffmpeg", ["-hide_banner", "-encoders"]);
      const render = (codec: string, ...args: string[]) =>
        reelIn(
          root,
          "render",
          "--range",
          "0-19",
          "--workers",
          "2",
          "--codec",
          codec,
          "--output",
          codec + "." + extension,
          "--json",
          ...args,
        );
      const av1 = await render("av1", "--fps", "60", "--crf", "40", "--preset", "7");
      if (!encoders.includes("libsvtav1")) {
        expect(av1.code).toBe(2);
        expect(JSON.parse(av1.stdout).error).toContain("libsvtav1");
        return;
      }
      expect(av1.code, av1.stdout + av1.stderr).toBe(0);
      const h264 = await render("h264");
      expect(h264.code, h264.stdout + h264.stderr).toBe(0);
      const streams = async (name: string) => {
        const { stdout } = await run("ffprobe", [
          "-v",
          "error",
          "-count_frames",
          "-show_entries",
          "format=format_name:stream=codec_name,pix_fmt,nb_read_frames,avg_frame_rate",
          "-of",
          "json",
          join(root, name),
        ]);
        const { format, streams } = JSON.parse(stdout);
        expect(format.format_name.split(",")).toContain(extension === "mkv" ? "matroska" : "mp4");
        return streams;
      };
      expect(await streams("av1." + extension)).toMatchObject([
        { codec_name: "av1", pix_fmt: "yuv420p10le", nb_read_frames: "60", avg_frame_rate: "60/1" },
        { codec_name: "aac" },
      ]);
      expect(await streams("h264." + extension)).toMatchObject([
        { codec_name: "h264", pix_fmt: "yuv420p", nb_read_frames: "20", avg_frame_rate: "20/1" },
        { codec_name: "aac" },
      ]);
      expect(await audioOf(join(root, "av1." + extension))).toEqual(
        await audioOf(join(root, "h264." + extension)),
      );
    },
  );

  test("--range starts the mix at its first frame", async () => {
    await reelIn(root, "render", "-o", "range.mp4", "--range", "24-59", ...withWorkers([]));

    expect(await clicksIn(join(root, "range.mp4"))).toEqual([
      expect.closeTo(0.3, 2),
      expect.closeTo(1.3, 2),
      expect.closeTo(1.64, 2),
    ]);
  });

  test("--scene plays what is heard on the clip's frames, from its first frame", async () => {
    await reelIn(root, "render", "-o", "b1.mp4", "--scene", "b1", ...withWorkers([]));

    expect(await clicksIn(join(root, "b1.mp4"))).toEqual([expect.closeTo(0.5, 2)]);
  });
});

describe("volume over time and loops", () => {
  let root: string;

  beforeAll(async () => {
    root = await fixtureProject("audio-volume");
    const tone = new Float32Array(Math.round(RATE * 2)).map(
      (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / RATE),
    );
    await writeWav(join(root, "src/tone.wav"), tone);
    await writeWav(join(root, "src/click.wav"), clickTrack({ bpm: 60, seconds: 0.5, offset: 0.1 }));
    await writeWav(join(root, "src/clicks.wav"), clickTrack({ bpm: 75, seconds: 1.2 }));
    const render = async (...args: string[]) => {
      const result = await reelIn(root, "render", ...args, ...withWorkers(["--json"]));
      expect(JSON.parse(result.stdout).findings).toEqual([]);
      expect(result.code, result.stderr).toBe(0);
    };
    await Promise.all([
      render("-o", "out.mp4"),
      render("-o", "range.mp4", "--range", "10-39"),
      render("-o", "loops.mp4", "--range", "45-119"),
    ]);
  });

  /** The level of a render around each of `times`, over 0.1 s, as a share of its level from `t0` to `t1`. */
  const levels = async (name: string, times: number[], [t0, t1]: [number, number]) => {
    const samples = await decodeMono(join(root, name), 48_000);
    const rms = (a: number, b: number) => {
      let sum = 0;
      const [from, to] = [Math.round(a * 48_000), Math.round(b * 48_000)];
      for (let i = from; i < to; i++) sum += samples[i]! ** 2;
      return Math.sqrt(sum / (to - from));
    };
    const full = rms(t0, t1);
    return times.map((t) => rms(t - 0.05, t + 0.05) / full);
  };

  test("the gain follows its points through the clip, also from a later frame", async () => {
    // Gains 0 to 1 over the first second, 1 until 1.5 s, down to 0 at 2 s.
    const heard = await levels("out.mp4", [0.25, 0.5, 0.75, 1.75, 1.9], [1.1, 1.4]);
    [0.25, 0.5, 0.75, 0.5, 0.2].forEach((want, i) => expect(heard[i]).toBeCloseTo(want, 1));
    // From frame 10 (0.5 s): the same points, 0.5 s earlier.
    const shifted = await levels("range.mp4", [0.25, 1.25], [0.6, 0.9]);
    [0.75, 0.5].forEach((want, i) => expect(shifted[i]).toBeCloseTo(want, 1));
  });

  test("a loop repeats the file or its fragment until its clip ends, from the matching point in a range", async () => {
    const after = (times: number[], t: number) => times.filter((time) => time >= t);
    expect(after(await clicksIn(join(root, "out.mp4")), 2)).toEqual(
      [2.1, 2.6, 3.1, 3.6, 4.2, 4.7, 5.2, 5.7].map((t) => expect.closeTo(t, 2)),
    );
    // From 2.25 s: the first loop 0.25 s into its file.
    expect(await clicksIn(join(root, "loops.mp4"))).toEqual(
      [0.35, 0.85, 1.35, 1.95, 2.45, 2.95, 3.45].map((t) => expect.closeTo(t, 2)),
    );
  });
});

describe("audio sources", () => {
  test("a missing file, a video without sound, an empty file and a file on another host are findings; a sound that starts after its file's start keeps its delay, whole and in a range", async () => {
    const root = await fixtureProject("audio-broken");
    await colourVideo(join(root, "src/mute.mp4"), { frames: 5, size: "16x16", pts: "N/10" });
    await colourVideo(join(root, "src/late.mov"), {
      frames: 10,
      size: "16x16",
      pts: "N/10",
      clicks: [0],
      audioDelay: 0.4,
    });
    await writeWav(join(root, "src/empty.wav"), new Float32Array(0));
    await mkdir(join(root, "public"));
    await writeWav(join(root, "public/odd.wav"), new Float32Array(4800).fill(0.5));
    const odd = await readFile(join(root, "public/odd.wav"));
    odd.writeUInt16LE(0x1234, 20);
    await writeFile(join(root, "public/odd.wav"), odd);
    await writeWav(
      join(root, "clicks.wav"),
      clickTrack({ bpm: 60 / 0.373, seconds: 0.9, offset: 0.227 }),
    );
    await run("ffmpeg", [
      "-v",
      "error",
      "-i",
      join(root, "clicks.wav"),
      join(root, "public/clicks.mp3"),
    ]);

    const { code, json } = await renderJson(root);
    await reelIn(root, "render", "-o", "range.mp4", "--range", "2-9", ...withWorkers([]));

    expect(code).toBe(1);
    const at = (line: number) => ({ file: "src/video.tsx", line });
    expect(json.findings).toEqual([
      expect.objectContaining({
        code: "network_request_blocked",
        ...at(16),
        message: expect.stringContaining("https://example.com/music.mp3"),
      }),
      expect.objectContaining({
        code: "media_unreadable",
        ...at(22),
        message: expect.stringContaining("data: URL"),
        fix: expect.stringContaining("without ?inline"),
      }),
      expect.objectContaining({
        code: "missing_file",
        ...at(12),
        message: "audio gone.wav does not exist in the project",
      }),
      expect.objectContaining({
        code: "media_unreadable",
        ...at(13),
        message: expect.stringContaining("src/empty.wav has no audio samples"),
      }),
      expect.objectContaining({
        code: "media_unreadable",
        ...at(14),
        message: expect.stringContaining("src/mute.mp4 has no audio track"),
        fix: expect.stringContaining("add muted"),
      }),
      expect.objectContaining({
        code: "media_unreadable",
        ...at(18),
        message: "audio public/odd.wav cannot be decoded",
      }),
    ]);
    // late.mov at 0.4 s; clicks.mp3 at 0.227 and 0.6 s, or 0.027 and 0.4 s from frame 2.
    expect(await clicksIn(join(root, "out.mp4"))).toEqual([
      expect.closeTo(0.227, 2),
      expect.closeTo(0.4, 2),
      expect.closeTo(0.6, 2),
    ]);
    expect(await clicksIn(join(root, "range.mp4"))).toEqual([
      expect.closeTo(0.027, 2),
      expect.closeTo(0.2, 2),
      expect.closeTo(0.4, 2),
    ]);
  });
});

describe("footage timing", () => {
  let root: string;

  beforeAll(async () => {
    root = await fixtureProject("video-timing");
    await colourVideo(join(root, "src/clip.mov"), {
      frames: 30,
      size: "64x36",
      pts: "N/10",
      clicks: [0.2, 0.9, 1.7, 2.6],
    });
  });

  test("hold, speed and fit show the source frame their arithmetic names, as FFmpeg decodes it", async () => {
    const { frames } = await captureAll(root, 2);
    const reference = await decodedFrames(join(root, "src/clip.mov"), 32, 18);
    const centre = (await rows(frames, 320, 90)).map((row): [number, number, number] => [
      row[480]!,
      row[481]!,
      row[482]!,
    ]);
    const shown = centre.map((rgb) =>
      rgb.every((value, i) => value === WHITE[i]) ? -1 : nearest(rgb, reference.colours).index,
    );

    // #t=0,0.5 held: then the frame at 0.5 s; #t=0.5 at twice the speed;
    // #t=1.5,2.5 fitted to 5 frames, twice the speed too; #t=2.5 held past
    // the file's end on its last frame; #t=2.8 without a hold: nothing after
    // the file's end.
    expect(shown).toEqual(
      [
        [0, 1, 2, 3, 4, 5, 5, 5, 5, 5],
        [5, 7, 9, 11, 13],
        [15, 17, 19, 21, 23],
        [25, 26, 27, 28, 29, 29, 29, 29],
        [28, 29, -1, -1],
      ].flat(),
    );
  });

  test("the mix plays each stretch at its speed, pitch kept, and a hold is silent", async () => {
    const { code } = await renderJson(root);

    expect(code).toBe(0);
    // Clicks at 0.2, 0.9, 1.7 and 2.6 s of the file: 0.2 s; held from 0.5 s,
    // silent; 0.9 s at 1 s + 0.4 / 2; 1.7 s at 1.5 s + 0.2 / 2; 2.6 s at 2 s + 0.1.
    // atempo overlaps windows of tens of milliseconds, so a sped-up click
    // starts up to 15 ms early; half a frame at 30 fps is 17 ms.
    const clicks = await clicksIn(join(root, "out.mp4"));
    const expected = [0.2, 1.2, 1.6, 2.1];
    expect(clicks).toHaveLength(expected.length);
    clicks.forEach((t, i) => expect(Math.abs(t - expected[i]!)).toBeLessThan(0.017));
  });
});

describe("footage timing, sound", () => {
  let root: string;

  beforeAll(async () => {
    root = await fixtureProject("audio-timing");
    await mkdir(join(root, "public"));
    const ffmpeg = (...args: string[]) => run("ffmpeg", ["-v", "error", "-y", ...args]);
    await ffmpeg("-f", "lavfi", "-i", "sine=f=440:d=2", join(root, "public/tone.wav"));
    await ffmpeg(
      "-f",
      "lavfi",
      "-i",
      "color=red:s=64x36:r=10:d=1",
      "-f",
      "lavfi",
      "-i",
      "sine=f=440:d=3",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "pcm_s16le",
      join(root, "src/long.mov"),
    );
  });

  /** The loudest sample of the render `name` between `t0` and `t1` seconds. */
  const peak = async (name: string, t0: number, t1: number) => {
    const samples = await decodeMono(join(root, name), 48_000);
    let max = 0;
    for (let i = Math.round(t0 * 48_000); i < Math.min(samples.length, t1 * 48_000); i++) {
      max = Math.max(max, Math.abs(samples[i]!));
    }
    return max;
  };

  test("one frame of a slowed sound, rendered alone, is heard, also its last", async () => {
    await reelIn(root, "render", "-o", "one.mp4", "--range", "15-15", ...withWorkers([]));
    await reelIn(root, "render", "-o", "last.mp4", "--range", "39-39", ...withWorkers([]));

    expect(await peak("one.mp4", 0.02, 0.08)).toBeGreaterThan(0.1);
    expect(await peak("last.mp4", 0.02, 0.08)).toBeGreaterThan(0.1);
  });

  test("a held video whose sound outlasts its picture is silent through the hold", async () => {
    const { code } = await renderJson(root);

    expect(code).toBe(0);
    expect(await peak("out.mp4", 4.1, 4.9)).toBeGreaterThan(0.1);
    expect(await peak("out.mp4", 5.1, 6.9)).toBeLessThan(0.01);
  });

  test("reel audio hears the mix as the render does: a hold is silent", async () => {
    const run = await reelIn(root, "audio", "--json");
    const mix = JSON.parse(run.stdout) as {
      tracks: { src: string; frames: number[] }[];
      silences: { frames: number[] }[];
    };

    // The slowed tone over 0–4 s; long.mov's sound for its picture's 1 s, then silence.
    expect(mix.tracks.map((one) => one.frames)).toEqual([
      [0, 39],
      [40, 49],
    ]);
    // Silence is judged in 100 ms blocks, a frame here; the filter's ring may take one.
    expect(mix.silences).toEqual([{ frames: [expect.any(Number), 69] }]);
    expect(mix.silences[0]!.frames[0]).toBeGreaterThanOrEqual(50);
    expect(mix.silences[0]!.frames[0]).toBeLessThanOrEqual(51);
  });
});

describe("zoom", () => {
  test("shows the region of the source's pixels, from the whole frame", async () => {
    const root = await fixtureProject("video-zoom");
    await run("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=blue:s=640x360:r=10:d=1",
      "-vf",
      "drawbox=x=320:y=180:w=320:h=180:color=yellow:t=fill",
      "-pix_fmt",
      "yuv420p",
      join(root, "src/clip.mp4"),
    ]);

    const { frames } = await captureAll(root, 1);

    const blue = (rgb: number[]) => rgb[2]! > 200 && rgb[0]! < 60;
    const yellow = (rgb: number[]) => rgb[0]! > 200 && rgb[2]! < 60;
    // The whole frame: blue top left, yellow bottom right.
    expect(blue(await pixel(frames[0]!, 10, 10))).toBe(true);
    expect(yellow(await pixel(frames[0]!, 310, 170))).toBe(true);
    // Half way, the view box is (160, 90) 480×270: the yellow quarter starts at a third.
    expect(blue(await pixel(frames[1]!, 100, 55))).toBe(true);
    expect(yellow(await pixel(frames[1]!, 112, 65))).toBe(true);
    // The region: yellow everywhere.
    expect(yellow(await pixel(frames[2]!, 10, 10))).toBe(true);
  });
});

describe("data-hold on footage and dead_stretch", () => {
  test("silences dead_stretch only while the picture holds, not while still footage plays", async () => {
    const root = await fixtureProject("checks/dead_stretch_footage");
    await colourVideo(join(root, "src/moving.mp4"), { frames: 10, size: "64x36", pts: "N/10" });
    await run("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=gray:s=64x36:r=10:d=7",
      "-pix_fmt",
      "yuv420p",
      join(root, "src/still.mp4"),
    ]);

    const result = await reelIn(root, "check", ...withWorkers(["--json"]));
    const stills = (JSON.parse(result.stdout).findings as Finding[]).filter(
      (finding) => finding.code === "dead_stretch",
    );

    expect(stills.map((finding) => finding.frames)).toEqual([[0, 59]]);
  });
});

describe("media_ends_early", () => {
  test("footage that runs out before its clip, but not one that fills it, holds or fits, nor a short sound", async () => {
    const root = await fixtureProject("checks/media_ends_early");
    await colourVideo(join(root, "src/clip.mp4"), { frames: 10, size: "64x36", pts: "N/10" });
    await mkdir(join(root, "public"));
    await run("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=f=440:d=0.5",
      join(root, "public/tone.wav"),
    ]);

    const result = await reelIn(root, "check", "--at", "0", ...withWorkers(["--json"]));
    const ends = (JSON.parse(result.stdout).findings as Finding[]).filter(
      (finding) => finding.code === "media_ends_early",
    );

    expect(ends).toEqual([
      {
        code: "media_ends_early",
        severity: "note",
        file: "src/video.tsx",
        line: 14,
        clip: "bad",
        clipFrames: [5, 9],
        frames: [5, 9],
        message:
          '<video src="src/clip.mp4"> runs out at f5 (0.90 s into the file), 5 frames before its clip ends: no picture shows on them',
        fix: 'add data-hold to keep its last picture until the clip ends, add data-speed="fit" with #t=<start>,<end> to stretch it over the clip, or give the clip frames={5}',
      },
    ]);
  });
});

describe("transition_same_footage", () => {
  test("a fade between two moments of one file, held or playing, but not a cut, another file, or footage that starts after the fade or ran out before it", async () => {
    const root = await fixtureProject("checks/transition_same_footage");
    for (const name of ["recording", "other"]) {
      await colourVideo(join(root, `src/${name}.mp4`), { frames: 30, size: "64x36", pts: "N/10" });
    }

    const result = await reelIn(root, "check", "--at", "0", ...withWorkers(["--json"]));
    const blends = (JSON.parse(result.stdout).findings as Finding[]).filter(
      (finding) => finding.code === "transition_same_footage",
    );

    expect(blends).toEqual([
      {
        code: "transition_same_footage",
        severity: "note",
        file: "src/video.tsx",
        line: 20,
        clip: "blend",
        frames: [6, 9],
        clipFrames: [0, 3],
        message:
          '<Clip name="blend"> enters with a 4-frame transition while the clip before it shows the same footage, src/recording.mp4: two moments of one recording show at once',
        fix: "cut instead: remove enter from this <Clip>, which then starts where the clip before it ends, 4 frames later; shorten a clip by 4 frames to keep the video's length",
      },
      {
        code: "transition_same_footage",
        severity: "note",
        file: "src/video.tsx",
        line: 46,
        clip: "held",
        frames: [70, 73],
        clipFrames: [0, 3],
        message:
          '<Clip name="held"> enters with a 4-frame transition while the clip before it shows the same footage, src/recording.mp4: two moments of one recording show at once',
        fix: "cut instead: remove enter from this <Clip>, which then starts where the clip before it ends, 4 frames later; shorten a clip by 4 frames to keep the video's length",
      },
    ]);
  });
});

test("speed splits into atempo stages of at most 2× and at least 0.5×: one stage of 4× drops a click", () => {
  expect(tempo(1)).toBe("");
  expect(tempo(4)).toBe("apad=pad_dur=0.5,atempo=2,atempo=2,asetpts=N/SR/TB,");
  expect(tempo(0.25)).toBe("apad=pad_dur=0.5,atempo=0.5,atempo=0.5,asetpts=N/SR/TB,");
});
