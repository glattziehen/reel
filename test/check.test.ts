import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { Finding } from "../src/checks/findings.ts";
import { initProject } from "../src/project/init.ts";
import { fixture, fixtureProject, linkModules, project, reelIn, withWorkers } from "./reel.ts";
import { tempDir } from "./temp.ts";

type Checked = { code: number; findings: Finding[]; sampled: number[]; root: string };

/** `reel check --json` in a copy of fixture `name`. */
async function check(name: string, ...args: string[]): Promise<Checked> {
  const root = await fixtureProject(name);
  const run = await reelIn(root, "check", ...withWorkers(["--json", ...args]));
  return { code: run.code, ...JSON.parse(run.stdout), root };
}

/** The lines of `src/video.tsx` marked `/* expect *\/` or `// expect`: the elements a finding must name. */
async function expectedLines(name: string): Promise<number[]> {
  const text = await readFile(join(fixture(name), "src", "video.tsx"), "utf8");
  return text
    .split("\n")
    .flatMap((line, index) => (/\/[/*] expect\b/.test(line) ? [index + 1] : []));
}

const located = (finding: Finding) => ({
  code: finding.code,
  file: finding.file,
  line: finding.line,
  clip: finding.clip,
  frames: finding.frames,
});

// Each fixture is one project whose clips are the defect (`bad`), its clean
// twin and, where the code has one, the opt-out: one sweep shows that only
// the defect is reported, over exactly its frames. Clips last 10 frames at
// 10 fps, so `bad` spans frames 0–9.
describe.concurrent("reel check: each measured code on its fixture", () => {
  const cases: [string, string, RegExp][] = [
    ["text_overflow", "error", /131\.\d×15 px but its box is 60×24 px/],
    ["text_overlap", "error", /"Second line" overlaps "First line" \(src\/video\.tsx:13\)/],
    ["text_occluded", "error", /hidden under the div at src\/video\.tsx:28/],
    ["clipped_by_ancestor", "warning", /cut off by an ancestor with overflow: hidden/],
    ["outside_safe_zone", "warning", /reaches 23 px outside the text safe zone/],
    ["text_too_small", "warning", /font size 3\.6 px on screen, minimum 4\.7 px/],
    ["low_contrast", "warning", /contrast 1\.\d:1 .* minimum 3:1 for its 16 px text/],
  ];
  test.each(cases)("%s: only the bad clip, over its frames", async (code, severity, message) => {
    const result = await check(`checks/${code}`);

    const [line] = await expectedLines(`checks/${code}`);
    expect(result.findings.map(located)).toEqual([
      { code, file: "src/video.tsx", line, clip: "bad", frames: [0, 9] },
    ]);
    const [found] = result.findings;
    expect(found!.severity).toBe(severity);
    expect(found!.message).toMatch(message);
    expect(found!.fix).toEqual(expect.any(String));
    expect(found!.rect).toEqual(expect.objectContaining({ w: expect.any(Number) }));
  });

  test("out_of_canvas: the defect, a ticker that never rests and an image off a corner; an entrance from off the canvas is a transition and a band past both sides a bleed", async () => {
    const result = await check("checks/out_of_canvas");

    const [ticker, bad, corner] = await expectedLines("checks/out_of_canvas");
    expect(result.findings.map(located)).toEqual([
      { code: "out_of_canvas", file: "src/video.tsx", line: bad, clip: "bad", frames: [0, 9] },
      {
        code: "out_of_canvas",
        file: "src/video.tsx",
        line: ticker,
        clip: "ticker",
        frames: [50, 69],
      },
      {
        code: "out_of_canvas",
        file: "src/video.tsx",
        line: corner,
        clip: "corner",
        frames: [80, 89],
      },
    ]);
    expect(result.findings[0]!.message).toMatch(/reaches 20 px outside the 320×180 canvas/);
  });

  test("line_too_brief: three words seen on frames 25–27, bounded by the samples around them", async () => {
    const result = await check("checks/line_too_brief");

    // Samples at frames 22 and 30 miss it: at most frames 23–29, 0.7 s, under the 1.05 s three words need.
    const [line] = await expectedLines("checks/line_too_brief");
    expect(result.findings.map(located)).toEqual([
      { code: "line_too_brief", file: "src/video.tsx", line, clip: "bad", frames: [25, 27] },
    ]);
    expect(result.findings[0]!.message).toMatch(/at most 0\.70 s .* 3 words need 1\.05 s/);
  });

  test("dead_stretch: 4 s without a change; a moving clip and one with data-hold pass", async () => {
    const result = await check("checks/dead_stretch");

    expect(result.findings.map(located)).toEqual([
      { code: "dead_stretch", file: undefined, line: undefined, clip: undefined, frames: [0, 39] },
    ]);
    expect(result.findings[0]!.message).toMatch(/nothing on screen changes for 3\.9 s/);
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
});

describe("reel check: scenes of the kind an agent writes", () => {
  test("a realistic 1920×1080 video yields nothing", async () => {
    const result = await check("checks/realistic", "--workers", "4");

    expect(result.findings).toEqual([]);
    expect(result.code).toBe(0);
  });
});

describe.concurrent("reel check: what the page and the compiler report", () => {
  test("a clean project yields nothing, in one line of text", async () => {
    const root = await fixtureProject("two-clips");

    const run = await reelIn(root, "check", ...withWorkers([]));

    expect(run.code).toBe(0);
    expect(run.stdout).toMatch(/^no findings · \d+ frames sampled\n$/);
  });

  test("the reel init scaffold passes, types included", async () => {
    const root = await tempDir();
    await initProject(root);
    await linkModules(root);

    const run = await reelIn(root, "check", ...withWorkers(["--json"]));

    expect(JSON.parse(run.stdout).findings).toEqual([]);
    expect(run.code).toBe(0);
  });

  test("type_error names the line TypeScript reports, beside a video that renders", async () => {
    const result = await check("type-error");

    expect(result.findings).toEqual([
      expect.objectContaining({
        code: "type_error",
        severity: "error",
        file: "src/video.tsx",
        line: 7,
        message: "Type 'number' is not assignable to type 'string'. (TS2322)",
      }),
    ]);
    expect(result.sampled.length).toBeGreaterThan(0);
  });

  test("runtime_error over the frames whose render threw, local to --scene", async () => {
    const [video, scene] = await Promise.all([
      check("runtime-error"),
      check("runtime-error", "--scene", "countdown"),
    ]);

    // The clip starts at video frame 10 and throws from its own frame 5.
    expect(video.findings.filter((one) => one.code === "runtime_error")).toEqual([
      expect.objectContaining({ frames: [15, 19], message: "the page threw: no frame 5" }),
    ]);
    expect(scene.findings).toEqual([
      expect.objectContaining({ code: "runtime_error", frames: [5, 9] }),
    ]);
    expect(scene.sampled).toEqual([0, 2, 5, 7, 9]);
  });

  test("timeline_invalid stops the sweep; timeline_cut warns and it goes on", async () => {
    const [invalid, cut] = await Promise.all([check("timeline-invalid"), check("timeline-cut")]);

    expect(invalid.code).toBe(1);
    expect(invalid.sampled).toEqual([]);
    expect(invalid.findings).toEqual([
      expect.objectContaining({ code: "timeline_invalid", file: "src/video.tsx", line: 8 }),
    ]);
    expect(cut.code).toBe(0);
    expect(cut.findings).toContainEqual(
      expect.objectContaining({ code: "timeline_cut", file: "src/video.tsx", line: 6 }),
    );
  });

  test("timeline_invalid when useReel() is called outside <Reel>", async () => {
    const root = await project({
      "src/video.tsx": `import { Reel, useReel } from "reel";
export default function Video() {
  const { fps } = useReel();
  return <Reel width={320} height={180} fps={fps} frames={10} />;
}`,
    });
    await linkModules(root);

    const run = await reelIn(root, "check", ...withWorkers(["--json"]));

    expect(run.code).toBe(1);
    expect(JSON.parse(run.stdout).findings).toEqual([
      expect.objectContaining({
        code: "timeline_invalid",
        message: expect.stringMatching(/^useReel\(\) was called outside <Reel>/),
      }),
    ]);
  });

  test("media findings from the page, and a missing image once though lint and the page both see it", async () => {
    const result = await check("images-broken");

    expect(result.findings.map((one) => [one.code, one.line])).toEqual(
      expect.arrayContaining([
        ["missing_file", 7],
        ["missing_file", 9],
        ["media_unreadable", 8],
      ]),
    );
    expect(result.findings.filter((one) => one.line === 7)).toHaveLength(1);
  });

  test("network_request_blocked from the page, also when a seek runs into it", async () => {
    const [boot, late] = await Promise.all([check("blocked-fetch"), check("late-blocked")]);

    expect(boot.findings).toContainEqual(
      expect.objectContaining({
        code: "network_request_blocked",
        message:
          "blocked a request to https://example.com/data.json; renders may only load files from the project",
      }),
    );
    const blocked = late.findings.filter((one) => one.code === "network_request_blocked");
    expect(blocked.map((one) => [one.message.match(/example\.com\/\S+;/)![0], one.frames])).toEqual(
      [
        ["example.com/boot.png;", undefined],
        ["example.com/late.json;", [5, 9]],
      ],
    );
  });
});

/** `reel check --json` on a project written from `files`, with its node_modules linked. */
async function checkFiles(files: Record<string, string>, ...args: string[]): Promise<Checked> {
  const root = await project(files);
  await linkModules(root);
  const run = await reelIn(root, "check", ...withWorkers(["--json", ...args]));
  return { code: run.code, ...JSON.parse(run.stdout), root };
}

describe.concurrent("reel check: cases that once went wrong", () => {
  test("text_overlap names the text that paints on top, by z-index, not document order", async () => {
    const result = await checkFiles({
      "src/video.tsx": `import { Clip, Reel } from "reel";
const text = { position: "absolute", margin: 0, font: "16px sans-serif", color: "#fff" } as const;
export default function Video() {
  return (
    <Reel width={320} height={180} fps={2}>
      <Clip frames={4} style={{ background: "#000" }}>
        <p style={{ ...text, left: 60, top: 60, zIndex: 50 }}>First line</p>
        <p style={{ ...text, left: 70, top: 66, zIndex: 10 }}>Second line</p>
      </Clip>
    </Reel>
  );
}`,
    });

    // 2 fps, below the default 4 samples per second: every frame is sampled.
    expect(result.sampled).toEqual([0, 1, 2, 3]);
    expect(result.findings).toEqual([
      expect.objectContaining({
        code: "text_overlap",
        line: 7,
        message: expect.stringMatching(/^"First line" overlaps "Second line"/),
      }),
    ]);
  });

  test("faint text under a transparent overlay is low contrast, not hidden", async () => {
    const result = await checkFiles({
      "src/video.tsx": `import { Clip, Reel } from "reel";
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={10} style={{ background: "#202020" }}>
        <p style={{ position: "absolute", margin: 0, left: 60, top: 70, font: "16px sans-serif", color: "#242424" }}>Faint words</p>
        <div style={{ position: "absolute", inset: 0, background: "linear-gradient(transparent, transparent 80%, #000)" }} />
      </Clip>
    </Reel>
  );
}`,
    });

    expect(result.findings.map((one) => one.code)).toEqual(["low_contrast"]);
  });

  test("a frame that fails between samples is reported at its frame, and the sweep's findings stand", async () => {
    const result = await checkFiles({
      "src/video.tsx": `import { Clip, Reel, useFrame } from "reel";
function Still() {
  if (useFrame() === 1) throw new Error("frame 1");
  return <p style={{ position: "absolute", margin: 0, left: 60, top: 70, font: "16px sans-serif", color: "#fff" }}>Still</p>;
}
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={42} style={{ background: "#000" }}><Still /></Clip>
    </Reel>
  );
}`,
    });

    // Frame 1 is not sampled; the dead stretch looks there and fails.
    expect(result.sampled).not.toContain(1);
    expect(result.sampled.length).toBeGreaterThan(5);
    expect(result.findings).toContainEqual(
      expect.objectContaining({
        code: "runtime_error",
        frames: [1, 1],
        message: "the page threw: frame 1",
      }),
    );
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
        frames: [0, 17],
      },
    ]);
    expect(JSON.parse(three!.stdout)).toEqual(found);
  });
});
