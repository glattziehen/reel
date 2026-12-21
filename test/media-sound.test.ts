import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { beforeAll, describe, expect, test } from "vitest";
import { decodeMono } from "../src/audio/decode.ts";
import { clickTrack, RATE, writeWav } from "./audio.ts";
import { colourVideo, renderJson, writeAudioMix, clicksIn } from "./media.ts";
import { audioOf, fixtureProject, reelIn, withWorkers } from "./reel.ts";

const run = promisify(execFile);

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
