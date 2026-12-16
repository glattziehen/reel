import { execFile } from "node:child_process";
import { copyFile, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { beforeAll, describe, expect, test } from "vitest";
import { decodeMono } from "../src/audio/decode.ts";
import { integrated, powerSums } from "../src/audio/loudness.ts";
import type { Finding } from "../src/checks/findings.ts";
import { isVoice, VOICE_RATE } from "../src/audio/voice.ts";
import { parseWhisperJson } from "../src/audio/words.ts";
import {
  beatErrors,
  clickTimes,
  clickTrack,
  pathWith,
  RATE,
  writeWav,
  type ClickTrack,
} from "./audio.ts";
import { colourVideo } from "./media.ts";
import { fixture, fixtureProject, reel, reelIn, reelWith } from "./reel.ts";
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

  test("a three-minute MP3 is analysed in under 3 s", async () => {
    const wav = join(dir, "drums-128.wav");
    const mp3 = join(dir, "drums-128.mp3");
    const { samples, beats } = drums(128, 180);
    await writeWav(wav, samples);
    await run("ffmpeg", ["-v", "error", "-y", "-i", wav, "-b:a", "192k", mp3]);

    const started = performance.now();
    const { json } = await analyse(mp3);
    const seconds = (performance.now() - started) / 1000;

    console.log(`reel audio on a 3-minute MP3: ${seconds.toFixed(2)} s, CLI start included`);
    expect(seconds).toBeLessThan(3);
    expect(json.beats).toHaveLength(beats.length);
    expect(Math.max(...beatErrors(beats, json.beats))).toBeLessThan(0.01);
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

type MixJson = {
  fps: number;
  frames: number;
  loudness?: number;
  peak?: { frame: number; db: number };
  tracks: {
    src: string;
    voice: boolean;
    frames: number[];
    loudness?: number;
    gain?: number;
    ranOut?: boolean;
  }[];
  segments: { frames: number[]; clip?: string; loudness?: number; voice?: number }[];
  limiter: { frames: number[]; db: number }[];
  silences: { frames: number[]; after?: string }[];
  findings: { code: string; fix?: string }[];
};

/** The volumes a mix finding's fix names, in order. */
function fixVolumes(fix: string): string[] {
  return [...fix.matchAll(/ to ([\d.]+) \(now/g)].map((match) => match[1]!);
}

describe("reel audio without a file: the video's mix", () => {
  async function mix(root: string, ...args: string[]) {
    const [json, text] = await Promise.all([
      reelWith({ cwd: root }, "audio", "--json", ...args),
      reelWith({ cwd: root }, "audio", ...args),
    ]);
    return { code: json.code, json: JSON.parse(json.stdout) as MixJson, text: text.stdout };
  }

  test("levels each track and scene, tells the voice, and finds it buried", async () => {
    const { code, json, text } = await mix(await fixtureProject("checks/voice_buried"));

    expect(code).toBe(0);
    expect(json).toMatchObject({ fps: 30, frames: 180 });
    expect(json.tracks).toEqual([
      expect.objectContaining({ src: "public/music.mp3", voice: false, frames: [0, 179] }),
      // The file opens with a frame of silence: heard from f16.
      expect.objectContaining({ src: "public/voice.mp3", voice: true, frames: [16, 135] }),
    ]);
    // The voice is about −17 LUFS, the music about −16.
    expect(json.tracks[1]!.loudness).toBeCloseTo(-17, 0);
    expect(json.segments).toHaveLength(2);
    expect(json.segments[1]!.voice).toBeLessThan(0);
    expect(json.limiter).toEqual([]);
    expect(json.silences).toEqual([]);
    expect(json.findings.map((one) => one.code)).toEqual(["voice_buried"]);
    expect(text).toMatch(/^mix: 180 frames at 30 fps, -1\d\.\d LUFS/);
    expect(text).toMatch(/\n  f16–f135 public\/voice\.mp3 \(voice\): -1\d\.\d LUFS/);
    expect(text).toContain("note voice_buried (src/video.tsx:11, f15–");
    expect(text).toMatch(/\n  if not intended: set public\/music\.mp3.s data-volume/);
  });

  test("names the limiter's cut, and silence after a track that ran out", async () => {
    const root = await fixtureProject("checks/voice_buried");
    // The 6 s music in a 10 s clip, no voice: silent from 6 s on.
    await writeFile(
      join(root, "src/video.tsx"),
      `import { Clip, Reel } from "reel";
export default function Video() {
  return (
    <Reel width={320} height={180} fps={30}>
      <Clip name="bed" frames={300}><audio src="/music.mp3" data-volume="3" /></Clip>
    </Reel>
  );
}
`,
    );

    const { json, text } = await mix(root);

    expect(json.tracks).toEqual([
      expect.objectContaining({ src: "public/music.mp3", frames: [0, 179], ranOut: true }),
    ]);
    expect(json.segments).toEqual([expect.objectContaining({ frames: [0, 299], clip: "bed" })]);
    // Silence is measured in 100 ms blocks: it starts within one of the music's end.
    expect(json.silences).toEqual([
      { frames: [expect.any(Number), 299], after: "public/music.mp3" },
    ]);
    expect(json.silences[0]!.frames[0]).toBeGreaterThanOrEqual(180);
    expect(json.silences[0]!.frames[0]).toBeLessThanOrEqual(183);
    expect(json.limiter.length).toBeGreaterThan(0);
    expect(json.findings.map((one) => one.code)).toContain("mix_overload");
    expect(text).toMatch(/\nsilence: f18\d–f299, after public\/music\.mp3 ran out/);
    expect(text).toMatch(/\nlimiter: f\d+–f\d+ must cut \d+\.\d dB/);
  });

  test("the fixes' volumes clear their findings", async () => {
    const [voice, overload] = await Promise.all([
      fixtureProject("checks/voice_buried"),
      fixtureProject("checks/mix_overload"),
    ]);
    const before = await Promise.all([mix(voice), mix(overload)]);
    const volumes = before.map(({ json }) => fixVolumes(json.findings[0]!.fix!));
    expect(volumes).toEqual([["0.28"], ["1.375", "1.375"]]);
    const edit = async (root: string, from: RegExp, to: string) => {
      const video = join(root, "src/video.tsx");
      await writeFile(video, (await readFile(video, "utf8")).replace(from, to));
    };
    await edit(
      voice,
      /<audio src="\/music\.mp3" \/>/,
      '<audio src="/music.mp3" data-volume="0.28" />',
    );
    await edit(overload, /data-volume="2\.5"/g, 'data-volume="1.375"');

    const [clear, under] = await Promise.all([mix(voice), mix(overload)]);
    expect(clear.json.findings).toEqual([]);
    expect(clear.json.segments[1]!.voice).toBeGreaterThanOrEqual(9.5);
    expect(under.json.findings).toEqual([]);
    expect(under.json.limiter).toEqual([]);
  });

  test("a fix lowers every bed under the voice by one factor, enough for the worst of them", async () => {
    const root = await fixtureProject("checks/voice_buried");
    // A quiet bed throughout, and a loud one for 0.7 s inside the line.
    const video = (quiet: string, loud: string) => `import { Clip, Reel } from "reel";
export default function Video() {
  return (
    <Reel width={320} height={180} fps={30} frames={180}>
      <Clip frames={180}><audio src="/music.mp3" data-volume="${quiet}" /></Clip>
      <Clip start={60} frames={21}><audio src="/music.mp3#t=2" data-volume="${loud}" /></Clip>
      <Clip start={15} frames={125}><audio src="/voice.mp3" /></Clip>
    </Reel>
  );
}
`;
    await writeFile(join(root, "src/video.tsx"), video("0.7", "8"));

    const before = await mix(root);
    const buried = before.json.findings.filter((one) => one.code === "voice_buried");
    expect(buried).toHaveLength(1);
    const [quiet, loud] = fixVolumes(buried[0]!.fix!);
    await writeFile(join(root, "src/video.tsx"), video(quiet!, loud!));

    const after = await mix(root);
    expect(after.json.findings.filter((one) => one.code === "voice_buried")).toEqual([]);
  });

  test("tells each placement of one JSX line apart", async () => {
    const root = await fixtureProject("checks/voice_buried_clean");
    // The same line component, placed for the whole line and for its first second.
    const video = (first: string, second: string) => `import { Clip, Reel } from "reel";
function Line() {
  return <audio src="/voice.mp3" />;
}
export default function Video() {
  return (
    <Reel width={320} height={180} fps={30} frames={300}>
      <Clip ${first}><Line /></Clip>
      <Clip ${second}><Line /></Clip>
    </Reel>
  );
}
`;
    const long = 'name="long" start={0} frames={125}';
    const short = 'name="short" start={200} frames={30}';
    const voices = async () =>
      Object.fromEntries((await mix(root)).json.tracks.map((one) => [one.frames![0], one.voice]));

    await writeFile(join(root, "src/video.tsx"), video(long, short));
    expect(await voices()).toEqual({ 1: true, 201: false });
    await writeFile(join(root, "src/video.tsx"), video(short, long));
    expect(await voices()).toEqual({ 1: true, 201: false });
    const inside = await mix(root, "--scene", "long");
    expect(inside.json.tracks.map((one) => one.voice)).toEqual([true]);
  });

  test("maps a track's samples back to the frames that placed it, at any rate", async () => {
    const root = await fixtureProject("checks/mix_overload_clean");
    const video = join(root, "src/video.tsx");
    await writeFile(
      video,
      (await readFile(video, "utf8"))
        .replace("fps={30} frames={30}", "fps={165} frames={200}")
        .replace("<Clip frames={30}", "<Clip start={6} frames={100}"),
    );

    const { json } = await mix(root);

    // From frame 6 to its clip's end: the tone outlasts it.
    expect(json.tracks.map((one) => one.frames)).toEqual([
      [6, 105],
      [6, 105],
    ]);
  });

  test("a track ends on its clip's last frame, however the rate rounds", async () => {
    const root = await fixtureProject("checks/mix_overload_clean");
    const video = join(root, "src/video.tsx");
    // At 29 fps frame 3 starts at sample 4,966 and frame 6 at 9,931.
    await writeFile(
      video,
      (await readFile(video, "utf8"))
        .replace("fps={30} frames={30}", "fps={29} frames={30}")
        .replace("<Clip frames={30}", "<Clip start={3} frames={3}"),
    );

    const { json } = await mix(root);

    expect(json.tracks.map((one) => one.frames)).toEqual([
      [3, 5],
      [3, 5],
    ]);
  });

  test("a video without sound reports its scenes and nothing else", async () => {
    const { code, json, text } = await mix(await fixtureProject("two-clips"));

    expect(code).toBe(0);
    expect(json).toMatchObject({ tracks: [], limiter: [], silences: [], findings: [] });
    expect(json.segments.length).toBeGreaterThan(0);
    expect(text).toContain("no sound");
  });

  test("held footage whose picture cannot be read is unreadable, and out of the mix", async () => {
    const root = await fixtureProject("checks/voice_buried");
    await writeFile(
      join(root, "src/video.tsx"),
      `import { Clip, Reel } from "reel";
export default function Video() {
  return (
    <Reel width={320} height={180} fps={30} frames={90}>
      <Clip name="intro" frames={30}><audio src="/music.mp3" /></Clip>
      <Clip start={30} frames={60}><video src="/music.mp3" data-hold style={{ width: "100%" }} /></Clip>
    </Reel>
  );
}
`,
    );

    const { code, json } = await mix(root);

    expect(code).toBe(1);
    expect(json.tracks.map((one) => one.frames)).toEqual([[0, 29]]);
    expect(json.findings).toMatchObject([
      {
        code: "media_unreadable",
        line: 6,
        message: expect.stringMatching(/music\.mp3 cannot be decoded/),
      },
    ]);
    // Out of the scene, it is neither probed nor reported.
    const scene = await mix(root, "--scene", "intro");
    expect(scene.code).toBe(0);
    expect(scene.json.findings).toEqual([]);
  });

  test("a voice cut short by --scene is still told from its whole line", async () => {
    const root = await fixtureProject("checks/voice_buried");
    const video = join(root, "src/video.tsx");
    // 1.3 s from the middle of the line: too short to tell speech alone.
    await writeFile(
      video,
      (await readFile(video, "utf8")).replace(
        "</Reel>",
        '<Clip name="cut" start={60} frames={40} />\n    </Reel>',
      ),
    );

    const { json } = await mix(root, "--scene", "cut");

    expect(json.tracks.find((one) => one.src === "public/voice.mp3")?.voice).toBe(true);
    expect(json.findings.map((one) => one.code)).toEqual(["voice_buried"]);
  });

  test("--scene counts frames from that clip's first", async () => {
    const root = await fixtureProject("checks/voice_buried_clean");
    const video = join(root, "src/video.tsx");
    await writeFile(
      video,
      (await readFile(video, "utf8")).replace("<Clip start={15}", '<Clip name="line" start={15}'),
    );

    const { json } = await mix(root, "--scene", "line");

    expect(json.frames).toBe(125);
    expect(json.tracks).toEqual([
      expect.objectContaining({ src: "public/music.mp3", frames: [0, 124] }),
      expect.objectContaining({ src: "public/voice.mp3", voice: true, frames: [1, 120] }),
    ]);
    expect(json.findings).toEqual([]);
  });

  test("reel check --range measures the mix of every frame in the range, past its last sample", async () => {
    const root = await fixtureProject("checks/voice_buried");

    // Samples at f0 and f15, where the voice clip starts; the voice is heard from f16.
    const run = await reelWith(
      { cwd: root },
      "check",
      "--samples",
      "0.5",
      "--range",
      "0-58",
      "--workers",
      "2",
      "--json",
    );

    const json = JSON.parse(run.stdout) as { sampled: number[]; findings: Finding[] };
    expect(json.sampled).toEqual([0, 15]);
    expect(json.findings.filter((one) => one.code === "voice_buried")).toEqual([
      expect.objectContaining({ frames: [15, 58] }),
    ]);
  });
});

describe("data-loudness: each track levelled in the mix", () => {
  let root: string;

  beforeAll(async () => {
    root = await fixtureProject("audio-loudness");
    // One line, and the same line 14 dB down, as if recorded at another level.
    const voice = fixture("voice/voice.mp3");
    await mkdir(join(root, "public"));
    await Promise.all([
      run("ffmpeg", ["-v", "error", "-i", voice, join(root, "public/loud.wav")]),
      run("ffmpeg", [
        "-v",
        "error",
        "-i",
        voice,
        "-af",
        "volume=0.2",
        join(root, "public/quiet.wav"),
      ]),
      run("ffmpeg", [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=d=2",
        join(root, "public/silent.wav"),
      ]),
    ]);
  });

  async function mix(project: string, ...args: string[]) {
    const result = await reelWith({ cwd: project }, "audio", "--json", ...args);
    return { code: result.code, json: JSON.parse(result.stdout) as MixJson };
  }

  /** `value` within `tolerance` dB of `want`. */
  const near = (value: number | undefined, want: number, tolerance = 0.15) =>
    expect(Math.abs(value! - want)).toBeLessThanOrEqual(tolerance);

  async function copy(edit: (video: string) => string) {
    const project = await fixtureProject("audio-loudness");
    await cp(join(root, "public"), join(project, "public"), { recursive: true });
    const video = join(project, "src/video.tsx");
    await writeFile(video, edit(await readFile(video, "utf8")));
    return project;
  }

  test("two lines 14 dB apart both reach the target, and the report gives each its gain", async () => {
    const [levelled, text, plain] = await Promise.all([
      mix(root),
      reelWith({ cwd: root }, "audio"),
      copy((video) => video.replaceAll(" data-loudness={-20}", "")).then((project) => mix(project)),
    ]);

    expect(levelled.code).toBe(0);
    const [quiet, loud] = plain.json.tracks.map((one) => one.loudness!);
    expect(loud! - quiet!).toBeCloseTo(14, 0);
    expect(plain.json.tracks.every((one) => one.gain === undefined)).toBe(true);
    for (const track of levelled.json.tracks) near(track.loudness, -20);
    const [up, down] = levelled.json.tracks.map((one) => one.gain!);
    expect(up! - down!).toBeCloseTo(14, 0);
    near(up, -20 - quiet!);
    expect(levelled.json.segments.map((one) => one.loudness)).toEqual([-20, -20]);
    expect(text.stdout).toMatch(
      /public\/quiet\.wav \(voice\): -20 LUFS, peak [^,]+, levelled \+1\d\.\d dB/,
    );
  });

  test("a scene is levelled as the whole video is, data-volume scales the levelled track, and silence has no gain", async () => {
    const [whole, scene, cut, softer, silent] = await Promise.all([
      mix(root),
      mix(root, "--scene", "two"),
      mix(root, "--scene", "start"),
      copy((video) =>
        video.replace(
          'src="/loud.wav" data-loudness={-20}',
          'src="/loud.wav" data-loudness={-20} data-volume="0.5"',
        ),
      ).then((project) => mix(project)),
      copy((video) =>
        video.replace(
          '<audio src="/quiet.wav" data-loudness={-20} />',
          '<audio src="/quiet.wav" data-loudness={-20} /><audio src="/silent.wav" data-loudness={-20} />',
        ),
      ).then((project) => mix(project)),
    ]);

    const gain = whole.json.tracks[1]!.gain;
    expect(scene.json.tracks).toEqual([expect.objectContaining({ src: "public/loud.wav", gain })]);
    // The first 40 frames of the line alone would need another gain.
    expect(cut.json.tracks).toEqual([expect.objectContaining({ src: "public/loud.wav", gain })]);
    expect(cut.json.tracks[0]!.loudness).not.toBeCloseTo(-20, 1);
    expect(softer.json.tracks[1]).toMatchObject({ gain });
    near(softer.json.tracks[1]!.loudness, -26);
    expect(silent.json.tracks.find((one) => one.src === "public/silent.wav")).not.toHaveProperty(
      "gain",
    );
  });

  test("the render hears what the report does: each line at the target", async () => {
    const result = await reelIn(root, "render", "-o", "out.mp4", "--json");
    expect(result.code, result.stderr).toBe(0);

    const { stdout } = await run(
      "ffmpeg",
      ["-v", "error", "-i", join(root, "out.mp4"), "-ac", "2", "-ar", "48000", "-f", "f32le", "-"],
      { encoding: "buffer", maxBuffer: 1 << 28 },
    );
    // A copy: the output's bytes may not be 4-byte aligned.
    const stereo = new Float32Array(new Uint8Array(stdout).buffer);
    const sums = powerSums(stereo);
    const clip = Math.round((130 / 30) * 48_000);
    const lines = [integrated(sums, 0, clip), integrated(sums, clip, 2 * clip)];
    // AAC moves the level by a tenth of a dB or so.
    for (const level of lines) near(level, -20);
    near(lines[0], lines[1]!, 0.2);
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
        fix: 'install both as "Word timings" in .agents/skills/reel/voiceover.md shows',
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

/**
 * Kick on beats 1 and 3, snare on 2 and 4, a quieter hi-hat on every eighth
 * note, over a chord pad; first beat at 0.5 s. Returns the true beat times.
 */
function drums(bpm: number, seconds: number): { samples: Float32Array; beats: number[] } {
  let seed = 1;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const samples = new Float32Array(seconds * RATE);
  const beat = 60 / bpm;
  const chords = [220, 246.9, 196, 174.6];
  for (let i = 0; i < samples.length; i++) {
    const t = i / RATE;
    const bar = t / (4 * beat);
    const f = chords[Math.floor(bar) % 4]!;
    const swell = Math.min(1, ((bar % 1) * 4 * beat) / 0.3);
    samples[i] =
      0.08 * swell * (Math.sin(2 * Math.PI * f * t) + 0.5 * Math.sin(3 * Math.PI * f * t));
  }
  const add = (time: number, length: number, sound: (i: number) => number) => {
    const start = Math.round(time * RATE);
    for (let i = 0; i < length * RATE && start + i < samples.length; i++)
      samples[start + i]! += sound(i);
  };
  const beats = clickTimes({ bpm, seconds, offset: 0.5 });
  beats.forEach((time, k) => {
    if (k % 2 === 0) {
      add(
        time,
        0.3,
        (i) =>
          0.6 *
          Math.sin((2 * Math.PI * (50 + 100 * Math.exp(-i / 2000)) * i) / RATE) *
          Math.exp(-i / 6000),
      );
    } else {
      add(time, 0.2, (i) => 0.35 * noise() * Math.exp(-i / 3000));
    }
    for (const hat of [time, time + beat / 2])
      add(hat, 0.05, (i) => 0.15 * noise() * Math.exp(-i / 400));
  });
  return { samples, beats };
}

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
