import { execFile } from "node:child_process";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { beforeAll, describe, expect, test } from "vitest";
import { integrated, powerSums } from "../src/audio/loudness.ts";
import type { Finding } from "../src/checks/findings.ts";
import { fixture, fixtureProject, reelIn, reelWith } from "./reel.ts";

const run = promisify(execFile);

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
