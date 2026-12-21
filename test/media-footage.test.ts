import { execFile } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { beforeAll, describe, expect, test } from "vitest";
import { decodeMono } from "../src/audio/decode.ts";
import type { Finding } from "../src/checks/findings.ts";
import { tempo } from "../src/render/audio.ts";
import {
  captureAll,
  colourVideo,
  decodedFrames,
  nearest,
  renderJson,
  rows,
  WHITE,
  clicksIn,
} from "./media.ts";
import { fixtureProject, pixel, reelIn, withWorkers } from "./reel.ts";

const run = promisify(execFile);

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
