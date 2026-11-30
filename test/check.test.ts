import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { Finding } from "../src/checks/findings.ts";
import { initProject } from "../src/project/init.ts";
import { gif } from "./media.ts";
import {
  fixture,
  fixtureProject,
  linkModules,
  project,
  reelIn,
  solidPng,
  withWorkers,
} from "./reel.ts";
import { tempDir } from "./temp.ts";

type Checked = { code: number; findings: Finding[]; sampled: number[]; root: string };

/** `reel check --json` in a copy of fixture `name`. */
async function check(name: string, ...args: string[]): Promise<Checked> {
  const root = await fixtureProject(name);
  const run = await reelIn(root, "check", ...withWorkers(["--json", ...args]));
  return { code: run.code, ...JSON.parse(run.stdout), root };
}

/** The lines of `src/video.tsx` marked `/* expect *\/` or `// expect`: the elements a finding must name. */
async function expectedLines(name: string, file = "src/video.tsx"): Promise<number[]> {
  const text = await readFile(join(fixture(name), file), "utf8");
  return text
    .split("\n")
    .flatMap((line, index) => (/\/[/*] expect\b/.test(line) ? [index + 1] : []));
}

// The layout and contrast fixtures stand still on purpose, so most are
// mostly_still too; that code has fixtures of its own.
const moving = (findings: Finding[]) => findings.filter((one) => one.code !== "mostly_still");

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
    expect(moving(result.findings).map(located)).toEqual([
      { code, file: "src/video.tsx", line, clip: "bad", frames: [0, 9] },
    ]);
    const [found] = moving(result.findings);
    expect(found!.severity).toBe(severity);
    expect(found!.message).toMatch(message);
    expect(found!.fix).toEqual(expect.any(String));
    expect(found!.rect).toEqual(expect.objectContaining({ w: expect.any(Number) }));
  });

  test("out_of_canvas: the defect, a ticker that never rests and an image off a corner; an entrance from off the canvas is a transition and a band past both sides a bleed", async () => {
    const result = await check("checks/out_of_canvas");

    const [ticker, bad, corner] = await expectedLines("checks/out_of_canvas");
    expect(moving(result.findings).map(located)).toEqual([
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
    expect(moving(result.findings)[0]!.message).toMatch(/reaches 20 px outside the 320×180 canvas/);
  });

  test("line_too_brief: three words seen on frames 25–27, bounded by the samples around them", async () => {
    const result = await check("checks/line_too_brief");

    // Samples at frames 22 and 30 miss it: at most frames 23–29, 0.7 s, under the 1.05 s three words need.
    const [line] = await expectedLines("checks/line_too_brief");
    expect(moving(result.findings).map(located)).toEqual([
      { code: "line_too_brief", file: "src/video.tsx", line, clip: "bad", frames: [25, 27] },
    ]);
    expect(moving(result.findings)[0]!.message).toMatch(/at most 0\.70 s .* 3 words need 1\.05 s/);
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

  test("a slow scale driven by the frame, as dead_stretch's fix suggests, is deterministic", async () => {
    // Before the fix, 9 of 10 checks of this fixture reported nondeterministic_frame.
    const result = await check("checks/slow_scale");

    expect(result.findings).toEqual([]);
  });
});

describe.concurrent("reel check: what the page and the compiler report", () => {
  test("a clean project yields nothing, in one line of text", async () => {
    const root = await fixtureProject("two-clips");

    const run = await reelIn(root, "check", ...withWorkers([]));

    expect(run.code).toBe(0);
    expect(run.stdout).toMatch(/^no findings · \d+ frames sampled\n$/);
  });

  test("the reel init scaffold passes, types included, whole and scene by scene", async () => {
    const root = await tempDir();
    await initProject(root);
    await linkModules(root);

    // Each scene shows the other's text at its edge, during the fade: a
    // line there may show on beyond the scene, so it is not judged.
    const runs = await Promise.all(
      [[], ["--scene", "intro"], ["--scene", "end"]].map((args) =>
        reelIn(root, "check", ...withWorkers(["--json", ...args])),
      ),
    );

    for (const run of runs) {
      expect(JSON.parse(run.stdout).findings).toEqual([]);
      expect(run.code).toBe(0);
    }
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

  test("mostly_still: motion in every other interval between samples is found in the pairs looked between", async () => {
    // At 24 fps the samples fall every 6 frames, all on x = 0; the dot moves
    // inside every second interval, so half the video moves.
    const result = await checkFiles({
      "src/video.tsx": `import { Clip, Reel, useFrame } from "reel";
function Dot() {
  const frame = useFrame();
  const moving = Math.floor(frame / 6) % 2 === 1;
  return <div style={{ position: "absolute", left: 100 + (moving ? (frame % 6) * 20 : 0), top: 80, width: 20, height: 20, background: "#fff" }} />;
}
export default function Video() {
  return (
    <Reel width={320} height={180} fps={24}>
      <Clip frames={96} style={{ background: "#000" }}>
        <Dot />
      </Clip>
    </Reel>
  );
}`,
    });

    expect(result.findings.filter((one) => one.code === "mostly_still")).toEqual([]);
  });

  test("mostly_still: a flash every fifth frame of an otherwise still picture is 60% still", async () => {
    // At 5 fps most samples are adjacent frames: those equal pairs are known still.
    const result = await checkFiles({
      "src/video.tsx": `import { Clip, Reel, useFrame } from "reel";
function Flash() {
  const frame = useFrame();
  return <div style={{ position: "absolute", left: 100, top: 80, width: 40, height: 40, background: frame % 5 === 4 ? "#fff" : "#444" }} />;
}
export default function Video() {
  return (
    <Reel width={320} height={180} fps={5}>
      <Clip frames={51} style={{ background: "#000" }}>
        <Flash />
      </Clip>
    </Reel>
  );
}`,
    });

    expect(result.findings.map((one) => one.code)).toEqual(["mostly_still"]);
    expect(result.findings[0]!.message).toMatch(/does not change for (5\d|6\d)% of the video/);
  });

  test("a transition without a length fits short clips, leaving each a whole frame", async () => {
    // fade() is 18 frames at 30 fps. The 2-frame clip fades in over 1 frame
    // and keeps its second whole, so the next clip cuts; so does the 1-frame one.
    const result = await checkFiles(
      {
        "src/video.tsx": `import { Clip, Reel, Sequence, fade } from "reel";
const page = { background: "#000" };
export default function Video() {
  return (
    <Reel width={320} height={180} fps={30}>
      <Sequence>
        <Clip frames={10} style={page} />
        <Clip frames={2} style={{ background: "#fff" }} enter={fade()} />
        <Clip frames={10} style={page} enter={fade()} />
        <Clip frames={1} style={{ background: "#fff" }} enter={fade()} />
      </Sequence>
    </Reel>
  );
}`,
      },
      "--samples",
      "30",
    );

    expect(result.findings.filter((one) => one.code === "timeline_invalid")).toEqual([]);
    // 10 + 2 − 1 + 10 + 1 frames.
    expect(result.sampled.at(-1)).toBe(21);
  });

  test("timeline_invalid when appear() is called in the component that returns <Reel>", async () => {
    const root = await project({
      "src/video.tsx": `import { appear, Clip, Reel } from "reel";
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Clip frames={10}><p style={appear(0)}>Too early</p></Clip>
    </Reel>
  );
}`,
    });
    await linkModules(root);

    const run = await reelIn(root, "check", ...withWorkers(["--json"]));

    expect(run.code).toBe(1);
    expect(JSON.parse(run.stdout).findings).toEqual([
      expect.objectContaining({
        code: "timeline_invalid",
        message: expect.stringMatching(/^appear\(\) was used before <Reel> rendered/),
      }),
    ]);
  });

  test("animated_image, image_external_resource and media_added_late reach reel check", async () => {
    const images = await fixtureProject("image-checks");
    await writeFile(join(images, "public/ok.png"), await solidPng([0, 0, 255]));
    await gif(join(images, "public/spin.gif"), 3);
    await gif(join(images, "public/still.gif"), 1);
    const late = await fixtureProject("media-late");
    const run = async (root: string) =>
      JSON.parse((await reelIn(root, "check", ...withWorkers(["--json"]))).stdout)
        .findings as Finding[];

    const [imageFindings, lateFindings] = await Promise.all([run(images), run(late)]);

    const codes = new Set([...imageFindings, ...lateFindings].map((one) => one.code));
    for (const code of ["animated_image", "image_external_resource", "media_added_late"]) {
      expect(codes).toContain(code);
    }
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

  test("a missing image in a stylesheet once, at lint's line; one in a sheet lint does not read, from the page", async () => {
    // The page names the importing stylesheet, without a line, for all three.
    // An unused sheet that breaks on the same URL does not stand in for it.
    const result = await check("missing-css-image");

    const [card, first] = await expectedLines("missing-css-image", "src/styles.css");
    const [unused] = await expectedLines("missing-css-image", "src/unused.css");
    const missing = result.findings.filter((one) => one.code === "missing_file");
    expect(missing.map(({ file, line }) => ({ file, line }))).toEqual([
      { file: "src/styles.css", line: card },
      { file: "src/styles.css", line: first },
      { file: "src/unused.css", line: unused },
      { file: "src/styles.css", line: undefined },
    ]);
    expect(missing[3]!.message).toContain("second/missing.png");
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

  test("words of two sizes on one line do not overlap as lines", async () => {
    const result = await checkFiles({
      "src/video.tsx": `import { Clip, Reel } from "reel";
export default function Video() {
  return (
    <Reel width={640} height={360} fps={10}>
      <Clip frames={10} style={{ background: "#000", color: "#fff" }}>
        <div style={{ position: "absolute", left: 200, top: 100, font: "bold 120px serif" }}>m<span style={{ fontSize: 60, marginLeft: -20 }}>m</span></div>
      </Clip>
    </Reel>
  );
}`,
    });

    expect(result.findings).toEqual([]);
  });

  test("a heading revealed by a wipe is a transition, not clipped text", async () => {
    const result = await checkFiles({
      "src/video.tsx": `import { Clip, Reel, Sequence, wipe } from "reel";
const page = { background: "#111", color: "#fff", display: "grid", placeContent: "center", font: "96px sans-serif" };
export default function Video() {
  return (
    <Reel width={1280} height={720} fps={30}>
      <Sequence>
        <Clip name="a" frames={60} style={page}><h1 style={{ margin: 0 }}>First</h1></Clip>
        <Clip name="b" frames={60} enter={wipe(34, "left")} style={page}><h1 style={{ margin: 0 }}>Second</h1></Clip>
      </Sequence>
    </Reel>
  );
}`,
    });

    expect(result.findings).toEqual([]);
  });

  test("clips mapped from one JSX line, each entering with a slide, are each read as one line", async () => {
    const result = await check("clips-mapped-slide");

    expect(result.findings).toEqual([]);
  });

  test("one caption cut across clips rendered from one JSX line is one line, also with --scene", async () => {
    const results = await Promise.all([
      check("caption-across-clips"),
      check("caption-across-clips", "--scene", "part-1"),
      check("caption-moving-cut"),
    ]);

    for (const result of results) expect(result.findings).toEqual([]);
  });

  test("line_too_brief for text in a short clip; with --scene, not at the scene's edges", async () => {
    const [whole, scene] = await Promise.all([
      check("brief-scene"),
      check("brief-scene", "--scene", "short"),
    ]);

    const [line] = await expectedLines("brief-scene");
    const brief = (result: Checked) =>
      result.findings.filter((one) => one.code === "line_too_brief").map(located);
    expect(brief(whole)).toEqual([
      { code: "line_too_brief", file: "src/video.tsx", line, clip: "short", frames: [60, 69] },
    ]);
    // A clip from the same line could carry it on outside the scene, unseen.
    expect(brief(scene)).toEqual([]);
  });

  test("line_too_brief for a title at the end of a video without clips; words clipped out of sight are not read", async () => {
    const result = await checkFiles({
      "src/video.tsx": `import { Reel, useFrame } from "reel";
function Late() {
  const frame = useFrame();
  return (
    <div style={{ position: "absolute", inset: 0, background: "#000", color: "#fff", font: "32px sans-serif" }}>
      <p style={{ position: "absolute", left: 100, top: 60, margin: 0, width: 300, height: 40, overflow: "hidden", whiteSpace: "nowrap", opacity: frame < 10 ? 1 : 0 }}>
        Hi<span style={{ display: "inline-block", marginLeft: 400 }}>these words never show at all</span>
      </p>
      <p style={{ position: "absolute", left: 100, top: 200, margin: 0, opacity: frame >= 80 ? 1 : 0 }}>Eight words come too late to be read</p>
    </div>
  );
}
export default function Video() {
  return <Reel width={640} height={360} fps={10} frames={90}><Late /></Reel>;
}`,
    });

    // "Hi" shows for 1 s, enough for one word though not for the seven its clipped span holds.
    const brief = result.findings.filter((one) => one.code === "line_too_brief");
    expect(brief.map((one) => [one.line, one.frames])).toEqual([[9, [80, 89]]]);
  });

  test("occlusion: near-transparent text is not hidden by a faint overlay; an opt-out on a layer under the cover does not excuse the cover", async () => {
    const result = await checkFiles({
      "src/video.tsx": `import { Clip, Reel, Sequence } from "reel";
const text = { position: "absolute", left: 60, top: 70, margin: 0, font: "24px sans-serif" } as const;
const box = { position: "absolute", left: 50, top: 60, width: 200, height: 50 } as const;
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Sequence>
        <Clip name="ghost" frames={10} style={{ background: "#000" }}>
          <p style={{ ...text, color: "rgba(255, 255, 255, 0.01)" }}>Ghost words</p>
          <div style={{ ...box, background: "rgba(255, 255, 255, 0.05)" }} />
        </Clip>
        <Clip name="covered" frames={10} style={{ background: "#000" }}>
          <p style={{ ...text, color: "#fff" }}>Covered words</p>
          <div style={{ ...box, background: "rgba(0, 0, 0, 0.05)" }} data-allow-overlap />
          <div style={{ ...box, background: "#08f" }} />
        </Clip>
      </Sequence>
    </Reel>
  );
}`,
    });

    // The ghost text is too faint to read: low contrast, which it is, not hidden.
    expect(result.findings.map((one) => [one.code, one.clip])).toEqual([
      ["low_contrast", "ghost"],
      ["text_occluded", "covered"],
    ]);
  });

  test("contrast: a gradient clipped to text by its parent, and dark text on a panel the author made important, measure their own colours", async () => {
    const result = await checkFiles({
      "src/styles.css": `.headline { background: linear-gradient(90deg, #fde047, #f97316); -webkit-background-clip: text; background-clip: text; color: transparent; }
.panel { background: white !important; }`,
      "src/video.tsx": `import { Clip, Reel, Sequence } from "reel";
import "./styles.css";
const at = { position: "absolute", left: 100, top: 100, margin: 0, font: "bold 40px sans-serif" } as const;
export default function Video() {
  return (
    <Reel width={640} height={360} fps={10}>
      <Sequence>
        <Clip name="gradient" frames={20} style={{ background: "#111" }}>
          <div className="headline" style={at}><span>Gradient text</span></div>
        </Clip>
        <Clip name="panel" frames={20} style={{ background: "#111" }}>
          <div className="panel" style={{ ...at, padding: 20 }}><span style={{ color: "#000" }}>Dark on white</span></div>
        </Clip>
      </Sequence>
    </Reel>
  );
}`,
    });

    expect(moving(result.findings)).toEqual([]);
  });

  test("a title over one label, then another, is two short overlaps, not one long one; two captions on one line are judged apart", async () => {
    const result = await checkFiles(
      {
        "src/video.tsx": `import { Reel, useFrame } from "reel";
const text = { position: "absolute", margin: 0, font: "16px sans-serif", color: "#fff" } as const;
function Scene() {
  const frame = useFrame();
  return (
    <div style={{ position: "absolute", inset: 0, background: "#000" }}>
      <p style={{ ...text, left: 100, top: 60 }}>Title</p>
      {frame < 4 ? <p style={{ ...text, left: 105, top: 64 }}>Label A</p> : null}
      {frame >= 4 && frame < 8 ? <p style={{ ...text, left: 105, top: 64 }}>Label B</p> : null}
      <p style={{ ...text, left: 100, top: 120 }}>{frame < 4 ? "First caption" : frame < 8 ? "Second caption" : ""}</p>
    </div>
  );
}
export default function Video() {
  return <Reel width={320} height={180} fps={10} frames={30}><Scene /></Reel>;
}`,
      },
      "--samples",
      "10",
    );

    expect(result.findings.filter((one) => one.code === "text_overlap")).toEqual([]);
    const brief = result.findings.filter((one) => one.code === "line_too_brief" && one.line === 10);
    expect(brief.map((one) => one.frames)).toEqual([
      [0, 3],
      [4, 7],
    ]);
  });

  test("dead_stretch: a change on every midpoint between samples is seen; data-hold on text clipped out of sight holds nothing", async () => {
    const result = await checkFiles({
      "src/video.tsx": `import { Clip, Reel, Sequence, useFrame } from "reel";
function Blink() {
  return <div style={{ position: "absolute", inset: 0, background: useFrame() % 6 === 3 ? "#123" : "#000" }} />;
}
export default function Video() {
  return (
    <Reel width={320} height={180} fps={24}>
      <Sequence>
        <Clip name="blink" frames={97}><Blink /></Clip>
        <Clip name="held" frames={106} style={{ background: "#000" }}>
          <div style={{ position: "absolute", left: 100, top: 60, width: 100, height: 30, overflow: "hidden", background: "#222" }}>
            <span data-hold style={{ position: "relative", left: 300, color: "#fff", font: "16px sans-serif" }}>Away</span>
          </div>
        </Clip>
      </Sequence>
    </Reel>
  );
}`,
    });

    // The blink starts black, so frame 0 is empty too; that is not what this tests.
    const stills = result.findings.filter((one) => one.code === "dead_stretch");
    expect(stills.map((one) => one.frames)).toEqual([[97, 202]]);
  });

  test("--scene with --at checks only its frames: a frame elsewhere that throws on the way is not this frame's", async () => {
    const result = await checkFiles(
      {
        "src/video.tsx": `import { Clip, Reel, Sequence, useFrame } from "reel";
function Breaks() {
  if (useFrame() === 1) throw new Error("broken");
  return null;
}
const text = { position: "absolute", left: 100, top: 60, margin: 0, font: "16px sans-serif", color: "#fff" } as const;
export default function Video() {
  return (
    <Reel width={320} height={180} fps={10}>
      <Sequence>
        <Clip name="clean" frames={10} style={{ background: "#000" }}><p style={text}>Fine</p></Clip>
        <Clip name="after" frames={10} style={{ background: "#000" }}><Breaks /></Clip>
      </Sequence>
    </Reel>
  );
}`,
      },
      "--scene",
      "clean",
      "--at",
      "5",
    );

    expect(result.findings).toEqual([]);
    expect(result.code).toBe(0);
  });

  test("contrast measured again when an element appears outside the text's region", async () => {
    const result = await checkFiles({
      "src/video.tsx": `import { Reel, useFrame } from "reel";
function Scene() {
  const frame = useFrame();
  return (
    <div style={{ position: "absolute", inset: 0, background: "#000" }}>
      {frame >= 5 ? <div style={{ position: "absolute", left: 0, top: 0, width: 10, height: 10, zIndex: 5 }} /> : null}
      <p style={{ position: "absolute", left: 100, top: 60, margin: 0, font: "16px sans-serif", color: "#444" }}>Grey text</p>
    </div>
  );
}
export default function Video() {
  return <Reel width={320} height={180} fps={10} frames={20}><Scene /></Reel>;
}`,
    });

    expect(result.findings.map((one) => [one.code, one.frames])).toEqual([
      ["low_contrast", [0, 19]],
    ]);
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
