import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { Finding } from "../src/checks/findings.ts";
import { check, checkFiles, expectedLines, located, moving, type Checked } from "./check.ts";
import { fixtureProject, reelIn, withWorkers } from "./reel.ts";

// Each fixture is one project whose clips are the defect (`bad`), its clean
// twin and, where the code has one, the opt-out: one sweep shows that only
// the defect is reported, over exactly its frames. Clips last 10 frames at
// 10 fps, so `bad` spans frames 0–9.
describe.concurrent("reel check: each measured code on its fixture", () => {
  const cases: [string, string, RegExp][] = [
    ["text_overflow", "error", /"Overflowing words" runs \d+(\.\d)? px past its 60×24 px box/],
    ["text_occluded", "error", /hidden under the div at src\/video\.tsx:28/],
    ["text_too_small", "warning", /font size 2\.4 px on screen, minimum 3\.2 px/],
    ["low_contrast", "warning", /contrast 1\.\d:1 .* minimum 3:1 for its 16 px text/],
  ];
  test.each(cases)("%s: only the bad clip, over its frames", async (code, severity, message) => {
    const result = await check(`checks/${code}`);

    const [line] = await expectedLines(`checks/${code}`);
    expect(moving(result.findings).map(located)).toEqual([
      { code, file: "src/video.tsx", line, clip: "bad", frames: [0, 9] },
    ]);
    const [found] = moving(result.findings);
    expect(found!.severity).toBe(severity);
    expect(found!.message).toMatch(message);
    expect(found!.fix).toEqual(expect.any(String));
    expect(found!.rect).toEqual(expect.objectContaining({ w: expect.any(Number) }));
  });

  test("out_of_canvas: the defect and a ticker that never rests; an entrance from off the canvas is a transition, a ticker in a bar inside the canvas is inside, and images may bleed", async () => {
    const result = await check("checks/out_of_canvas");

    const [ticker, bad] = await expectedLines("checks/out_of_canvas");
    expect(moving(result.findings).map(located)).toEqual([
      { code: "out_of_canvas", file: "src/video.tsx", line: bad, clip: "bad", frames: [0, 9] },
      {
        code: "out_of_canvas",
        file: "src/video.tsx",
        line: ticker,
        clip: "ticker",
        frames: [50, 69],
      },
    ]);
    expect(moving(result.findings)[0]!.message).toMatch(/reaches 20 px outside the 320×180 canvas/);
  });

  test("text_overlap: two blocks, and lines set at 0.53; display leading at 0.78 passes", async () => {
    const result = await check("checks/text_overlap");

    const [bad, collide] = await expectedLines("checks/text_overlap");
    expect(moving(result.findings).map(located)).toEqual([
      { code: "text_overlap", file: "src/video.tsx", line: bad, clip: "bad", frames: [0, 9] },
      {
        code: "text_overlap",
        file: "src/video.tsx",
        line: collide,
        clip: "collide",
        frames: [40, 49],
      },
    ]);
    const [blocks, lines] = moving(result.findings);
    expect(blocks!.severity).toBe("warning");
    expect(blocks!.message).toMatch(/"Second line" overlaps "First line" \(src\/video\.tsx:14\)/);
    expect(lines!.fix).toMatch(/data-allow-overlap/);
  });

  test("line_too_brief: three words seen on frames 25–27, bounded by the samples around them", async () => {
    const result = await check("checks/line_too_brief");

    // Only the sample at frame 25 sees it; those at 20 and 30 miss it: at most frames 21–29, 0.9 s, under the 1.05 s three words need.
    const [line] = await expectedLines("checks/line_too_brief");
    expect(moving(result.findings).map(located)).toEqual([
      { code: "line_too_brief", file: "src/video.tsx", line, clip: "bad", frames: [25, 25] },
    ]);
    expect(moving(result.findings)[0]!.message).toMatch(/at most 0\.90 s .* 3 words need 1\.05 s/);
  });

  test("dead_stretch: 4 s without a change; a moving clip and one with data-hold pass", async () => {
    const result = await check("checks/dead_stretch");

    // data-hold excuses the held stretch, not the video: 8 s of 12 s are still.
    expect(result.findings.map(located)).toEqual([
      { code: "dead_stretch", file: undefined, line: undefined, clip: undefined, frames: [0, 39] },
      { code: "mostly_still", file: undefined, line: undefined, clip: undefined, frames: [0, 119] },
    ]);
    expect(result.findings[0]!.message).toMatch(/nothing on screen changes for 3\.9 s/);
  });

  test("mostly_still: a slideshow of cuts between still slides, and the same slides entering and drifting", async () => {
    const [slideshow, moving] = await Promise.all([
      check("checks/mostly_still"),
      check("checks/mostly_still_clean"),
    ]);

    expect(slideshow.findings.map(located)).toEqual([
      { code: "mostly_still", file: undefined, line: undefined, clip: undefined, frames: [0, 89] },
    ]);
    expect(slideshow.findings[0]!.severity).toBe("warning");
    expect(slideshow.findings[0]!.message).toMatch(
      /does not change for 9\d% of the video .* if the user asked for a still look, keep it/,
    );
    expect(moving.findings).toEqual([]);
    // fade() at 10 fps lasts 6 frames: 3 × 30 − 2 × 6.
    expect(moving.sampled.at(-1)).toBe(77);
  });

  test("mostly_still: motion that repeats with the sampling period, under data-hold, is seen between samples", async () => {
    // At 24 fps the samples fall every 6 frames, and so does every second
    // frame halfway between them: the dot is always at x = 0 there.
    const result = await checkFiles({
      "src/video.tsx": `import { Clip, Reel, useFrame } from "reel";
function Dot() {
  const frame = useFrame();
  return <div style={{ position: "absolute", left: 100 + (frame % 3) * 20, top: 80, width: 20, height: 20, background: "#fff" }} />;
}
export default function Video() {
  return (
    <Reel width={320} height={180} fps={24}>
      <Clip frames={120} style={{ background: "#000" }} data-hold>
        <Dot />
      </Clip>
    </Reel>
  );
}`,
    });

    expect(result.findings).toEqual([]);
  });

  test("first_frame_empty: a video that fades in from black, and one that shows its title at frame 0", async () => {
    const [empty, shown] = await Promise.all([
      check("checks/first_frame_empty"),
      check("checks/first_frame_empty_clean"),
    ]);

    expect(empty.findings.map(located)).toEqual([
      {
        code: "first_frame_empty",
        file: undefined,
        line: undefined,
        clip: undefined,
        frames: [0, 0],
      },
    ]);
    expect(shown.findings).toEqual([]);
  });

  test("voice_buried: a voice line over music at full volume, and over music 12 dB down", async () => {
    const [buried, clear] = await Promise.all([
      check("checks/voice_buried"),
      check("checks/voice_buried_clean"),
    ]);
    const mixed = (one: Checked) => one.findings.filter((f) => f.code === "voice_buried");

    const [only, ...rest] = mixed(buried);
    expect(rest).toEqual([]);
    expect(located(only!)).toEqual({
      code: "voice_buried",
      file: "src/video.tsx",
      line: 11,
      clip: undefined,
      frames: [15, expect.any(Number)],
    });
    expect(only!.frames![1]).toBeGreaterThan(120);
    expect(only!.message).toMatch(
      /^the voice in public\/voice\.mp3 is \d\.\d dB quieter than the other sound \(public\/music\.mp3\) while it speaks/,
    );
    expect(only!.fix).toMatch(
      /^set public\/music\.mp3's data-volume to 0\.2\d \(now 1\), so the voice's median lead over the rest is 10 dB/,
    );
    expect(mixed(clear)).toEqual([]);
  });

  test("mix_overload: two tones that sum 5 dB over the limiter, and the same at a third of the volume", async () => {
    const [loud, fine] = await Promise.all([
      check("checks/mix_overload"),
      check("checks/mix_overload_clean"),
    ]);
    const mixed = (one: Checked) => one.findings.filter((f) => f.code === "mix_overload");

    expect(mixed(loud)).toEqual([
      {
        code: "mix_overload",
        severity: "warning",
        file: "src/video.tsx",
        line: 9,
        frames: [0, 29],
        message:
          "the tracks playing here (public/tone.wav (line 9), public/tone.wav (line 10)) sum to a peak of +4.9 dBFS; the limiter must cut 5.1 dB, which flattens the sound",
        fix: "multiply each data-volume by 0.55: public/tone.wav (line 9) to 1.375 (now 2.5), public/tone.wav (line 10) to 1.375 (now 2.5)",
      },
    ]);
    expect(mixed(fine)).toEqual([]);
  });

  test("silent_film: a 16 s video without sound, and one with an <audio>", async () => {
    const [silent, sound] = await Promise.all([
      check("checks/silent_film", "--at", "0"),
      check("checks/silent_film_clean", "--at", "0"),
    ]);

    expect(silent.code).toBe(0);
    expect(silent.findings).toEqual([
      {
        code: "silent_film",
        severity: "info",
        message:
          "the video is 16 s long and has no audio: no <audio>, and no <video> without muted",
      },
    ]);
    expect(sound.findings).toEqual([]);
  });

  test("nondeterministic_frame: a timer lint sees and one it cannot; the same motion from the frame passes", async () => {
    const result = await check("checks/nondeterministic_frame");

    const [interval, timer, hidden] = await expectedLines("checks/nondeterministic_frame");
    expect(result.code).toBe(1);
    const [lint, ...frames] = result.findings;
    expect(located(lint!)).toEqual({
      code: "timer_or_raf",
      file: "src/video.tsx",
      line: interval,
      clip: undefined,
      frames: undefined,
    });
    // A timer moves the box by wall-clock time, so two captures of a frame
    // differ unless both happen on one tick: usually every sample, but under
    // load a sample can fall on equal ticks and split the span.
    const clips = { timer: [timer, 0, 9], hidden: [hidden, 10, 19] } as const;
    for (const found of frames) {
      expect(found.code).toBe("nondeterministic_frame");
      const [line, first, last] = clips[found.clip as keyof typeof clips];
      expect(found.line).toBe(line);
      expect(found.frames![0]).toBeGreaterThanOrEqual(first);
      expect(found.frames![1]).toBeLessThanOrEqual(last);
    }
    expect(new Set(frames.map((found) => found.clip))).toEqual(new Set(["timer", "hidden"]));
  });

  test("nondeterministic_frame where no element's box differs names the image or edge, the cause and the clip's frames", async () => {
    const result = await check("checks/nondeterministic_pixels");

    const [image, edge] = await expectedLines("checks/nondeterministic_pixels");
    const found = (finding: Finding) => ({ ...located(finding), clipFrames: finding.clipFrames });
    // The other seek path happens to draw both clips' last samples (9, 19) as the forward one does.
    expect(result.findings.map(found)).toEqual([
      {
        code: "nondeterministic_frame",
        file: "src/video.tsx",
        line: image,
        clip: "image",
        frames: [0, 5],
        clipFrames: [0, 5],
      },
      {
        code: "nondeterministic_frame",
        file: "src/video.tsx",
        line: edge,
        clip: "edge",
        frames: [10, 15],
        clipFrames: [0, 5],
      },
    ]);
    const [picture, scaled] = result.findings;
    expect(picture!.rect).toEqual({ x: 40, y: 60, w: 40, h: 40 });
    expect(picture!.message).toMatch(/inside <img> at src\/video\.tsx:\d+, .* the picture differs/);
    expect(scaled!.rect).toEqual({ x: 39, y: 59, w: 42, h: 42 });
    expect(scaled!.message).toMatch(
      /drawn by <div> at src\/video\.tsx:\d+, .* sub-pixel offset or scale/,
    );
    expect(scaled!.fix).toMatch(/from useFrame\(\) alone/);

    const text = await reelIn(result.root, "check", ...withWorkers(["--scene", "edge"]));
    expect(text.stdout).toContain(
      `error nondeterministic_frame (src/video.tsx:${edge}, f0–f5, edge +0–+5, 42×42 px at 39,59): `,
    );
  });
});

describe("reel check: scenes of the kind an agent writes", () => {
  test("a realistic 1920×1080 video yields nothing", async () => {
    const result = await check("checks/realistic", "--workers", "4");

    expect(result.findings).toEqual([]);
    expect(result.code).toBe(0);
  });

  test("word-by-word captions grouped by caption() from reel audio's words yield nothing", async () => {
    const result = await check("captions");

    expect(result.findings).toEqual([]);
    expect(result.code).toBe(0);
  });

  test("scenes sized to their voice lines, with text cued to a spoken word, yield nothing", async () => {
    const result = await check("voice-cues");

    expect(result.findings).toEqual([]);
    expect(result.code).toBe(0);
    // "next" starts on frame 96 of the first line, which starts 9 frames into its scene;
    // appear() starts 0.2 s (6 frames) before its frame.
    const texts = async (at: number) => {
      const run = await reelIn(result.root, "inspect", "--at", `${at}`, "--json");
      const dump = JSON.parse(run.stdout) as { elements: { text?: string }[] };
      return dump.elements.flatMap((one) => (one.text === undefined ? [] : [one.text]));
    };
    expect(await texts(98)).toEqual(["One frame"]);
    expect(await texts(110)).toEqual(["One frame", "Then the next"]);
  });

  test("a cue on a word the line does not say is timeline_invalid, quoting the line", async () => {
    const root = await fixtureProject("voice-cues");
    const video = join(root, "src/video.tsx");
    await writeFile(video, (await readFile(video, "utf8")).replace('"next one"', '"last one"'));

    const run = await reelIn(root, "check", "--json");

    expect(run.code).toBe(1);
    expect(JSON.parse(run.stdout).findings).toEqual([
      {
        code: "timeline_invalid",
        severity: "error",
        message:
          'cue("last one"): the line does not say it; it says "Every video starts with one frame. Here is how to make the next one count."',
        fix: "cue a word as the transcript has it, which `npx reel audio <file>` prints; if whisper misheard it, correct its text in the JSON",
      },
    ]);
  });

  test("a slow scale driven by the frame, as dead_stretch's fix suggests, is deterministic", async () => {
    // Before the fix, 9 of 10 checks of this fixture reported nondeterministic_frame.
    const result = await check("checks/slow_scale");

    expect(result.findings).toEqual([]);
  });

  test("rows that dim in turn on a compositor layer under a slow zoom are deterministic", async () => {
    // Before the tolerance, 4 or 5 of its 90 samples reported nondeterministic_frame.
    const result = await check("checks/composited_scale", "--samples", "30");

    expect(result.findings.filter((one) => one.code === "nondeterministic_frame")).toEqual([]);
  });
});

describe("reel check: sampling and output", () => {
  test("--at, --range and --samples choose the frames; --at excludes the others", async () => {
    const root = await fixtureProject("two-clips");
    const run = async (...args: string[]) =>
      JSON.parse((await reelIn(root, "check", ...withWorkers(["--json", ...args]))).stdout);

    // Two clips at 10 fps: intro 0–29, chart 20–59 (a 10-frame fade).
    expect((await run("--at", "3,40")).sampled).toEqual([3, 40]);
    expect((await run("--range", "10-20", "--samples", "2")).sampled).toEqual([10, 15, 20]);
    const both = await reelIn(root, "check", "--json", "--at", "3", "--samples", "2");
    expect(both.code).toBe(2);
    expect(JSON.parse(both.stdout).error).toMatch(/--at gives exact frames/);
  });

  test("negative frames count from the end; sampled names them resolved", async () => {
    const root = await fixtureProject("two-clips");
    const run = async (...args: string[]) =>
      JSON.parse((await reelIn(root, "check", ...withWorkers(["--json", ...args]))).stdout);

    expect((await run("--at", "-1,3")).sampled).toEqual([3, 59]);
    expect((await run("--range", "-10--1", "--samples", "2")).sampled).toEqual([50, 55, 59]);
  });

  test("writes .reel/findings.json on every run", async () => {
    const result = await check("checks/text_too_small");

    const written = JSON.parse(await readFile(join(result.root, ".reel", "findings.json"), "utf8"));
    expect(written).toEqual({ findings: result.findings, sampled: result.sampled });
  });

  test("nondeterministic_frame from state kept between renders, the same for one worker and three", async () => {
    const [one, three] = await Promise.all(
      ["1", "3"].map(async (workers) =>
        reelIn(
          await fixtureProject("checks/frame_history"),
          "check",
          "--json",
          "--workers",
          workers,
        ),
      ),
    );

    const [line] = await expectedLines("checks/frame_history");
    const found = JSON.parse(one!.stdout) as { findings: Finding[] };
    expect(found.findings.map(located)).toEqual([
      {
        code: "nondeterministic_frame",
        file: "src/video.tsx",
        line,
        clip: "history",
        frames: [0, 19],
      },
    ]);
    expect(JSON.parse(three!.stdout)).toEqual(found);
  });
});
