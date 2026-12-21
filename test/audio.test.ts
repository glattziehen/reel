import { execFile } from "node:child_process";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { beforeAll, describe, expect, test } from "vitest";
import { decodeMono } from "../src/audio/decode.ts";
import { isVoice, VOICE_RATE } from "../src/audio/voice.ts";
import { parseWhisperJson } from "../src/audio/words.ts";
import {
  beatErrors,
  clickTimes,
  clickTrack,
  drums,
  pathWith,
  RATE,
  writeWav,
  type ClickTrack,
} from "./audio.ts";
import { colourVideo } from "./media.ts";
import { fixture, fixtureProject, reel, reelWith } from "./reel.ts";
import { tempDir } from "./temp.ts";

const run = promisify(execFile);

type AudioJson = {
  duration: number;
  frames?: number;
  fps?: number;
  peak?: { t: number; frame?: number; db: number };
  loudness?: number;
  tempo?: number;
  beats: number[];
  beatFrames?: number[];
  words?: { text: string; t0: number; t1: number }[];
  findings: { code: string; severity: string; message: string }[];
};

let dir: string;
/** PATH with FFmpeg but no whisper-cli, so beat results do not depend on the machine. */
let plainPath: string;

beforeAll(async () => {
  dir = await tempDir("audio");
  plainPath = await pathWith(["ffmpeg"]);
});

async function analyse(file: string, ...args: string[]) {
  const result = await reelWith({ env: { PATH: plainPath } }, "audio", file, "--json", ...args);
  return { ...result, json: JSON.parse(result.stdout) as AudioJson };
}

describe("reel audio beats on click tracks", () => {
  const tracks: Record<string, ClickTrack> = {
    "90 bpm": { bpm: 90, seconds: 20 },
    "120 bpm": { bpm: 120, seconds: 20 },
    "128 bpm": { bpm: 128, seconds: 20 },
    "174 bpm, tempting to halve": { bpm: 174, seconds: 20 },
    "70 bpm, tempting to double": { bpm: 70, seconds: 20 },
    "140 bpm with accented downbeats, tempting to quarter": {
      bpm: 140,
      seconds: 20,
      accents: [1, 0.25, 0.25, 0.25],
    },
    "100 bpm starting at 2.37 s": { bpm: 100, seconds: 20, offset: 2.37 },
    "110 bpm over a sustained tone": { bpm: 110, seconds: 20, tone: 220 },
  };

  test.each(Object.entries(tracks))(
    "%s: every click found within 10 ms, no extra beats, tempo within 0.5%%",
    async (name, track) => {
      const file = join(dir, `${name.replaceAll(/\W+/g, "-")}.wav`);
      await writeWav(file, clickTrack(track));

      const { code, json } = await analyse(file);

      const truth = clickTimes(track);
      expect(code).toBe(0);
      expect(json.beats).toHaveLength(truth.length);
      expect(Math.max(...beatErrors(truth, json.beats))).toBeLessThan(0.01);
      expect(Math.min(...json.beats)).toBeGreaterThanOrEqual(0);
      expect(Math.abs(json.tempo! - track.bpm) / track.bpm).toBeLessThan(0.005);
    },
  );

  test("silence has no tempo and no beats", async () => {
    const file = join(dir, "silence.wav");
    await writeWav(file, new Float32Array(10 * RATE));

    const { code, json } = await analyse(file);

    expect(code).toBe(0);
    expect(json.tempo).toBeUndefined();
    expect(json.beats).toEqual([]);
  });

  test("a sustained tone alone has no beats", async () => {
    const file = join(dir, "tone.wav");
    await writeWav(
      file,
      Float32Array.from(
        { length: 10 * RATE },
        (_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / RATE),
      ),
    );

    const { json } = await analyse(file);

    expect(json.beats).toEqual([]);
  });
});

describe("reel audio beats on a drum pattern", () => {
  test("hi-hats on every eighth note do not double the tempo of a 95 bpm kick and snare", async () => {
    const file = join(dir, "drums-95.wav");
    const { samples, beats } = drums(95, 20);
    await writeWav(file, samples);

    const { json } = await analyse(file);

    expect(json.beats).toHaveLength(beats.length);
    expect(Math.max(...beatErrors(beats, json.beats))).toBeLessThan(0.01);
    expect(Math.abs(json.tempo! - 95) / 95).toBeLessThan(0.005);
  });
});

describe("reel audio in a project", () => {
  test("gives each time also as the nearest frame at the project's fps", async () => {
    // The fixture's video runs at 10 fps.
    const root = await fixtureProject("two-clips");
    await writeWav(join(root, "clicks.wav"), clickTrack({ bpm: 120, seconds: 4.04, offset: 0.26 }));

    const env = { env: { PATH: plainPath }, cwd: root };
    const [json, text] = await Promise.all([
      reelWith(env, "audio", "clicks.wav", "--json"),
      reelWith(env, "audio", "clicks.wav"),
    ]);

    const result = JSON.parse(json.stdout) as AudioJson;
    expect(result).toMatchObject({ duration: 4.04, frames: 41, fps: 10 });
    expect(result.peak!.frame).toBe(Math.round(result.peak!.t * 10));
    expect(result.beatFrames).toEqual(result.beats.map((t) => Math.round(t * 10)));
    expect(result.beatFrames!.slice(0, 3)).toEqual([3, 8, 13]);
    expect(text.stdout).toContain("duration: 4.04 s (41 frames at 10 fps)");
    expect(text.stdout).toContain("--details for all");
    const full = await reelWith(env, "audio", "clicks.wav", "--details");
    expect(full.stdout).not.toContain("--details for all");
    expect(full.stdout.length).toBeGreaterThan(text.stdout.length);
    expect(text.stdout).toMatch(/beats \(\d+\): f3 · 0\.2\ds, f8 · 0\.7\ds/);
  });

  test("times a sound that starts after its container's start as the render plays it", async () => {
    const root = await fixtureProject("two-clips");
    // Its click is at 0 in its sound, which starts 0.4 s into the file.
    await colourVideo(join(root, "late.mov"), {
      frames: 10,
      size: "16x16",
      pts: "N/10",
      clicks: [0],
      audioDelay: 0.4,
    });

    const run = await reelWith(
      { env: { PATH: plainPath }, cwd: root },
      "audio",
      "late.mov",
      "--json",
    );

    expect(JSON.parse(run.stdout).peak).toMatchObject({ t: expect.closeTo(0.4, 2), frame: 4 });
  });

  test("counts the frames that hold the whole sound from its samples, not its rounded duration", async () => {
    const root = await fixtureProject("two-clips");
    // 0.1 s and 2 samples: rounded to 0.1 s, but it spills into a second frame at 10 fps.
    await writeWav(join(root, "blip.wav"), new Float32Array(RATE / 10 + 2).fill(0.5));

    const run = await reelWith(
      { env: { PATH: plainPath }, cwd: root },
      "audio",
      "blip.wav",
      "--json",
    );

    expect(JSON.parse(run.stdout)).toMatchObject({ duration: 0.1, frames: 2, fps: 10 });
  });
});

describe("reel audio errors", () => {
  test("a missing file exits 2 with an error", async () => {
    const result = await reel("audio", join(dir, "nope.wav"), "--json");

    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout)).toEqual({ error: `no such file: ${join(dir, "nope.wav")}` });
  });

  test("a file FFmpeg cannot decode exits 2 with an error", async () => {
    const file = join(dir, "text.mp3");
    await writeFile(file, "not audio");

    const result = await reel("audio", file, "--json");

    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout).error).toMatch(/^cannot decode audio from .*text\.mp3/);
  });

  test("no file outside a project is a usage error", async () => {
    const result = await reel("audio", "--json");

    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout)).toEqual({
      error: "reel audio needs an audio file, or a project to report its mix",
    });
  });
});

describe("isVoice", () => {
  const at8k = (file: string) => decodeMono(file, VOICE_RATE);

  test("hears speech: a recorded voice and a synthetic one", async () => {
    expect(isVoice(await at8k(fixture("voice/jfk.mp3")))).toBe(true);
    expect(isVoice(await at8k(fixture("voice/voice.mp3")))).toBe(true);
  });

  test("does not take music or effects for speech", async () => {
    const make = async (name: string, args: string[]) => {
      const file = join(dir, name);
      await run("ffmpeg", ["-v", "error", "-y", ...args, file]);
      return at8k(file);
    };
    // Drums with a held tone under them, a held chord, notes with rests between them, noise.
    const clicks = join(dir, "voice-drums.wav");
    await writeWav(clicks, clickTrack({ bpm: 120, seconds: 6, tone: 220 }));
    const sounds = [
      await at8k(clicks),
      await make("chord.wav", [
        "-f",
        "lavfi",
        "-i",
        "sine=f=220:d=6",
        "-f",
        "lavfi",
        "-i",
        "sine=f=277:d=6",
        "-filter_complex",
        "amix=inputs=2",
      ]),
      await make("notes.wav", [
        "-f",
        "lavfi",
        "-i",
        "sine=f=330:d=6",
        "-af",
        "volume='if(lt(mod(t,0.5),0.25),1,0)':eval=frame",
      ]),
      await make("noise.wav", ["-f", "lavfi", "-i", "anoisesrc=d=4:a=0.3"]),
    ];
    expect(sounds.map(isVoice)).toEqual([false, false, false, false]);
  });
});

describe("reel audio words", () => {
  let speech: string;
  let model: string;

  beforeAll(async () => {
    speech = join(dir, "speech.wav");
    await writeWav(speech, clickTrack({ bpm: 120, seconds: 5 }));
    model = join(dir, "ggml-test.bin");
    await writeFile(model, "fake model");
  });

  /** A whisper-cli that records its arguments and writes the recorded jfk.json as its output. */
  async function fakeWhisper(): Promise<{ path: string; args: string }> {
    const args = join(await tempDir("whisper"), "args");
    const path = await pathWith(["ffmpeg", "cat"], {
      "whisper-cli": [
        `if [ "$1" = "--version" ]; then echo "whisper.cpp version: 1.9.6"; exit 0; fi`,
        `for arg in "$@"; do echo "$arg"; done > ${args}`,
        `while [ $# -gt 0 ]; do`,
        `  case "$1" in -f) input="$2"; shift ;; -of) output="$2"; shift ;; esac`,
        `  shift`,
        `done`,
        `[ -f "$input" ] || exit 3`,
        `cat ${fixture("whisper/jfk.json")} > "$output.json"`,
      ].join("\n"),
    });
    return { path, args };
  }

  test("writes timed transcripts without mounting the video and preserves them on failure", async () => {
    const root = await fixtureProject("two-clips");
    await writeFile(join(root, "src/video.tsx"), "unfinished");
    const other = join(root, "other.wav");
    await copyFile(speech, other);
    const whisper = await fakeWhisper();
    const args = [
      "audio",
      speech,
      other,
      "--write",
      "src/voice",
      "--fps",
      "25",
      "--require-words",
      "--model",
      model,
      "--json",
    ];
    const env = { cwd: root, env: { PATH: whisper.path } };
    const result = await reelWith(env, ...args);
    expect(result.code, result.stdout).toBe(0);
    expect(JSON.parse(result.stdout).paths).toEqual([
      "src/voice/speech.json",
      "src/voice/other.json",
    ]);
    const path = join(root, "src/voice/speech.json");
    const saved = JSON.parse(await readFile(path, "utf8"));
    expect(saved.fps).toBe(25);
    expect(saved.words[0].f0).toBe(8);
    expect((await reelWith(env, ...args)).code).toBe(0);
    await writeFile(path, "previous");
    await writeFile(other, "broken");
    expect((await reelWith(env, ...args)).code).not.toBe(0);
    expect(await readFile(path, "utf8")).toBe("previous");
    expect((await reelWith({ cwd: root, env: { PATH: plainPath } }, ...args)).code).not.toBe(0);
    expect(await readFile(path, "utf8")).toBe("previous");
  });

  test("without whisper-cli on PATH, words are absent and a note says why", async () => {
    const { code, json } = await analyse(speech, "--model", model);

    expect(code).toBe(0);
    expect(json.words).toBeUndefined();
    expect(json.findings).toEqual([
      {
        code: "word_timestamps_unavailable",
        severity: "note",
        message:
          "word timestamps need whisper.cpp's whisper-cli, on PATH or in ~/.cache/whisper.cpp",
        fix: "run `reel doctor` to check the transcriber and model paths",
      },
    ]);
  });

  test("with whisper-cli but no model, words are absent and the finding names --model and the variable", async () => {
    const whisper = await fakeWhisper();

    const result = await reelWith({ env: { PATH: whisper.path } }, "audio", speech, "--json");

    const json = JSON.parse(result.stdout) as AudioJson;
    expect(result.code).toBe(0);
    expect(json.words).toBeUndefined();
    expect(json.findings.map((finding) => finding.code)).toEqual(["word_timestamps_unavailable"]);
    expect(json.findings[0]!.message).toContain("--model <path> or REEL_WHISPER_MODEL");
  });

  test("whisper-cli and model.bin in the cache's whisper.cpp/ need neither PATH nor a model setting", async () => {
    const whisper = await fakeWhisper();
    const cache = await tempDir("cache");
    const home = join(cache, "whisper.cpp");
    await mkdir(home);
    await copyFile(join(whisper.path, "whisper-cli"), join(home, "whisper-cli"));
    await writeFile(join(home, "model.bin"), "fake model");

    const result = await reelWith(
      { env: { PATH: await pathWith(["ffmpeg", "cat"]), XDG_CACHE_HOME: cache } },
      "audio",
      speech,
      "--json",
    );

    const json = JSON.parse(result.stdout) as AudioJson;
    expect(json.findings).toEqual([]);
    expect(json.words).toHaveLength(22);
    const passed = (await readFile(whisper.args, "utf8")).trim().split("\n");
    expect(passed.slice(0, 2)).toEqual(["-m", join(home, "model.bin")]);
  });

  test("--model wins over the whisper home's model.bin: a missing one still exits 2", async () => {
    const whisper = await fakeWhisper();
    const cache = await tempDir("cache");
    await mkdir(join(cache, "whisper.cpp"));
    await writeFile(join(cache, "whisper.cpp/model.bin"), "fake model");

    const result = await reelWith(
      { env: { PATH: whisper.path, XDG_CACHE_HOME: cache } },
      "audio",
      speech,
      "--json",
      "--model",
      join(dir, "missing.bin"),
    );

    expect(result.code).toBe(2);
  });

  test.each([
    ["--model", (model: string) => [["--model", model], {}] as const],
    ["REEL_WHISPER_MODEL", (model: string) => [[], { REEL_WHISPER_MODEL: model }] as const],
  ])("with whisper-cli and a model from %s, words come from its JSON", async (_, source) => {
    const whisper = await fakeWhisper();
    const [args, env] = source(model);

    const result = await reelWith(
      { env: { PATH: whisper.path, ...env } },
      "audio",
      speech,
      "--json",
      ...args,
    );

    const json = JSON.parse(result.stdout) as AudioJson;
    expect(result.code).toBe(0);
    expect(json.findings).toEqual([]);
    expect(json.words).toHaveLength(22);
    expect(json.words![0]).toEqual({ text: "And", t0: 0.32, t1: 0.4 });
    const passed = (await readFile(whisper.args, "utf8")).trim().split("\n");
    expect(passed.slice(0, 2)).toEqual(["-m", model]);
    expect(passed.slice(4)).toEqual([
      "-l",
      "auto",
      "-ojf",
      "-ml",
      "1",
      "-sow",
      "-np",
      "-of",
      expect.any(String),
    ]);
  });

  test("a model path that does not exist exits 2", async () => {
    const whisper = await fakeWhisper();

    const result = await reelWith(
      { env: { PATH: whisper.path } },
      "audio",
      speech,
      "--json",
      "--model",
      join(dir, "missing.bin"),
    );

    expect(result.code).toBe(2);
    expect(JSON.parse(result.stdout)).toEqual({
      error: `no whisper model at ${join(dir, "missing.bin")}`,
    });
  });
});

describe("parseWhisperJson on output recorded from whisper.cpp 1.9.5 with -ojf -ml 1 -sow", () => {
  test("speech: one word per segment, punctuation kept, empty segments dropped", async () => {
    const words = parseWhisperJson(await readFile(fixture("whisper/jfk.json"), "utf8"));

    expect(words.map((word) => word.text).join(" ")).toBe(
      "And so my fellow Americans ask not what your country can do for you ask what you can do for your country.",
    );
    expect(words.at(-1)).toEqual({ text: "country.", t0: 10.02, t1: 10.76 });
  });

  test.each(["music", "silence"])("%s: the model's annotations are not words", async (name) => {
    const words = parseWhisperJson(await readFile(fixture(`whisper/${name}.json`), "utf8"));

    expect(words).toEqual([]);
  });
});

describe("reel audio levels", () => {
  test("a one-shot reports its duration, where it peaks and a loudness, though it is shorter than the meter's window", async () => {
    const samples = new Float32Array(Math.round(0.3 * RATE));
    const hit = Math.round(0.1 * RATE);
    for (let i = 0; hit + i < samples.length; i++) {
      samples[hit + i] =
        0.5 * Math.cos((2 * Math.PI * 1000 * i) / RATE) * Math.exp(-i / (0.02 * RATE));
    }
    const file = join(dir, "one-shot.wav");
    await writeWav(file, samples);

    const { code, json } = await analyse(file);

    expect(code).toBe(0);
    expect(json.duration).toBeCloseTo(0.3, 2);
    expect(json.peak!.t).toBeCloseTo(0.1, 2);
    expect(json.peak!.db).toBeCloseTo(-6, 0);
    expect(json.loudness).toBeGreaterThan(-40);
    expect(json.loudness).toBeLessThan(-6);
  });

  test("a louder copy of a clip measures louder by the same amount", async () => {
    const quiet = clickTrack({ bpm: 120, seconds: 6, accents: [0.2] });
    const loud = quiet.map((sample) => sample * 2);
    await writeWav(join(dir, "quiet.wav"), quiet);
    await writeWav(join(dir, "loud.wav"), loud);

    const a = (await analyse(join(dir, "quiet.wav"))).json;
    const b = (await analyse(join(dir, "loud.wav"))).json;

    expect(b.loudness! - a.loudness!).toBeCloseTo(6, 0);
    expect(b.peak!.db - a.peak!.db).toBeCloseTo(6, 0);
  });

  test("silence has a duration and neither peak nor loudness", async () => {
    const file = join(dir, "level-silence.wav");
    await writeWav(file, new Float32Array(RATE));

    const { json } = await analyse(file);

    expect(json.duration).toBeCloseTo(1, 2);
    expect(json.peak).toBeUndefined();
    expect(json.loudness).toBeUndefined();
  });
});
