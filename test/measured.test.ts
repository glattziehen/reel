import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { CheckContext } from "../src/checks/layout.ts";
import { countWords } from "../src/checks/text.ts";
import { readTimeCheck, type ReadData } from "../src/checks/timing.ts";
import { initProject } from "../src/project/init.ts";
import { fixture, project, reel } from "./reel.ts";

type Finding = {
  code: string;
  severity: string;
  time?: [number, number];
  file?: string;
  selector?: string;
  rect?: { x: number; y: number; w: number; h: number };
  message: string;
  fix?: string;
};

const check = async (dir: string, ...args: string[]) => {
  const result = await reel("check", dir, ...args, "--workers", "2", "--json");
  const json = JSON.parse(result.stdout) as { findings: Finding[]; sampled: number[] };
  // The fixtures' reel.json carry no version, so the version notice is not theirs to test.
  const findings = json.findings.filter((one) => one.code !== "reel_outdated");
  return { code: result.code, findings, sampled: json.sampled };
};

const located = (finding: Finding) => ({
  code: finding.code,
  file: finding.file,
  selector: finding.selector,
  time: finding.time,
});

// Each fixture is one project whose chapters are the defect (`bad`), its
// clean counterpart and, where the code has one, the opt-out: one sweep
// shows that only the defect is reported, over exactly its time. Chapters
// last 1 s at 10 fps, so `bad` spans 0–0.9 s.
describe.concurrent("reel check: each measured code on its fixture", () => {
  // The occlusion fixture's clean chapter has the cover at opacity 0.3: the
  // glyphs show through, so the pixels clear it. The contrast fixture's third
  // chapter is the bad text at opacity 0.3: not meant to be read, not judged.
  const cases: [string, string, string, RegExp][] = [
    ["text_overflow", "error", ".box", /131\.\d×15 px but its box is 60×24 px/],
    ["text_overlap", "error", ".b", /"Second line" overlaps "First line" \(\.a\)/],
    ["text_occluded", "error", ".text", /hidden under \.cover/],
    ["clipped_by_ancestor", "warning", "p", /cut off by an ancestor/],
    ["outside_safe_zone", "warning", ".text", /reaches 23 px outside the text safe zone/],
    ["text_too_small", "warning", ".text", /font size 3\.6 px on screen, minimum 4\.7 px/],
    ["low_contrast", "warning", ".text", /contrast 1\.\d:1 .* minimum 3:1 for its 16 px text/],
  ];
  test.each(cases)(
    "%s: only the defect, over its span",
    async (code, severity, selector, message) => {
      const result = await check(fixture(`checks/${code}`));

      expect(result.findings.map(located)).toEqual([
        { code, file: "bad/scene.html", selector, time: [0, 0.9] },
      ]);
      const [found] = result.findings;
      expect(found!.message).toMatch(message);
      expect(found!.fix).toEqual(expect.any(String));
      expect(found!.rect).toEqual(expect.objectContaining({ w: expect.any(Number) }));
      expect(found!.severity).toBe(severity);
    },
  );

  test("out_of_canvas: the defect, a ticker that never rests and an image off a corner; an entrance from off-canvas is a transition and a band off both sides a bleed", async () => {
    const result = await check(fixture("checks/out_of_canvas"));

    // Chapters: bad 0–1, clean 1–2, allowed 2–3, entrance 3–5, ticker 5–7,
    // band 7–8 (an image past both side edges), corner 8–9 (one half off a corner).
    expect(result.findings.map(located)).toEqual([
      { code: "out_of_canvas", file: "bad/scene.html", selector: ".text", time: [0, 0.9] },
      { code: "out_of_canvas", file: "ticker/scene.html", selector: ".text", time: [5, 6.9] },
      { code: "out_of_canvas", file: "corner/scene.html", selector: "canvas", time: [8, 8.9] },
    ]);
    expect(result.findings[0]!.message).toMatch(/reaches 20 px outside the 320×180 canvas/);
  });

  test("line_too_brief: three words seen for 0.3 s, bounded by the samples around them", async () => {
    const result = await check(fixture("checks/line_too_brief"));

    // Shown from 2.5 to 2.8 s; samples at 2.2 and 3 bound it to at most 0.8 s, under the 1.05 s three words need.
    expect(result.findings.map(located)).toEqual([
      { code: "line_too_brief", file: "bad/scene.html", selector: ".text", time: [2.5, 2.7] },
    ]);
    expect(result.findings[0]!.message).toMatch(/at most 0\.80 s .* 3 words need 1\.05 s/);
  });

  test("dead_stretch: 4 s without a change; a moving chapter and one with data-hold pass", async () => {
    const result = await check(fixture("checks/dead_stretch"));

    expect(result.findings.map(located)).toEqual([
      { code: "dead_stretch", file: undefined, selector: undefined, time: [0, 3.9] },
    ]);
    expect(result.findings[0]!.message).toMatch(/nothing on screen changes for 3\.9 s/);
  });

  test("first_frame_empty: a root that fades in from black, and one that shows its text at 0", async () => {
    const [empty, shown] = await Promise.all([
      check(fixture("checks/first_frame_empty/empty")),
      check(fixture("checks/first_frame_empty/shown")),
    ]);

    expect(empty.findings.map(located)).toEqual([
      { code: "first_frame_empty", file: undefined, selector: undefined, time: [0, 0] },
    ]);
    expect(shown.findings).toEqual([]);
  });

  test("silent_film: a 16 s root without sound, and one with an <audio>", async () => {
    const [silent, sound] = await Promise.all([
      check(fixture("checks/silent_film/silent"), "--at", "0"),
      check(fixture("checks/silent_film/sound"), "--at", "0"),
    ]);

    expect(silent.code).toBe(0);
    expect(silent.findings).toEqual([
      {
        code: "silent_film",
        severity: "info",
        message: "the video is 16 s long and has no audio: no <audio>, and no <video data-audio>",
      },
    ]);
    expect(sound.findings).toEqual([]);
  });

  test("expect: assertions that hold pass; each kind that fails, and each bad selector, is reported", async () => {
    const result = await check(fixture("checks/expect"));

    // Chapters: pass 0–2, fail 2–4, invalid 4–5.
    expect(result.findings.map(located)).toEqual([
      { code: "expect_failed", file: "fail/scene.js", selector: ".logo", time: [2.4, 2.4] },
      { code: "expect_failed", file: "fail/scene.js", selector: ".bg", time: [2.5, 3.9] },
      { code: "expect_failed", file: "fail/scene.js", selector: ".card", time: [2.5, 3.9] },
      { code: "expect_failed", file: "fail/scene.js", selector: ".subtitle", time: [2.7, 2.7] },
      {
        code: "expect_selector_invalid",
        file: "invalid/scene.js",
        selector: ".missing",
        time: [4, 4.9],
      },
      {
        code: "expect_selector_invalid",
        file: "invalid/scene.js",
        selector: ".title",
        time: [4, 4.9],
      },
    ]);
    // appearsBy at 0.4 s is sampled, though the grid alone has 0.2 and 0.5.
    expect(result.sampled).toContain(0.4);
    expect(result.sampled).toContain(2.4);
    expect(result.findings[3]!.message).toMatch(
      /\.title first appears at 3\.2 s, \.subtitle first appears at 2\.7 s/,
    );
    expect(result.findings[5]!.message).toMatch(/matches 2 elements/);
  });

  test("expect: an export that is not a list of assertions is scene_export_invalid", async () => {
    const dir = await project({
      "scene.html": `<p class="a" style="position: absolute; left: 100px; top: 80px; margin: 0">A</p>`,
      "scene.js": `export const expect = [{ appearsBy: ".a" }, { staysInFrame: ".a" }];
export default { duration: 1, build() {} };`,
    });

    const result = await check(dir);

    expect(result.findings).toEqual([
      expect.objectContaining({
        code: "scene_export_invalid",
        file: "scene.js",
        message: 'expect[0] is {"appearsBy":".a"}: not an assertion',
      }),
    ]);
  });
});

// Scenes of the kind an agent writes, each as a root with a `good` chapter
// and a `bad` one carrying a single deliberate defect. Nothing may be
// reported in `good`: these catch the false positives per-code fixtures miss.
describe.concurrent("reel check: realistic scenes at 1920×1080", () => {
  const scenes: [string, string, string[]][] = [
    // Per-letter spans with a staggered entrance and a slow push-in; the bad subtitle is 18 px.
    ["title-card", "text_too_small", [".subtitle"]],
    // A caption over a full-bleed photo with a Ken Burns zoom; the bad one has no backing panel.
    ["lower-third", "low_contrast", [".name", ".role"]],
    // Two columns, items revealed one by one; the bad right column starts inside the left one.
    [
      "columns",
      "text_overlap",
      [".right > ul > li:nth-of-type(1)", ".right > ul > li:nth-of-type(3)"],
    ],
    // A cross-fade between two chapters whose titles overlap during the declared overlap; the bad one has a badge over its title.
    ["crossfade", "text_occluded", ["h1"]],
  ];
  test.each(scenes)(
    "%s: the good version is clean, the bad one yields %s",
    async (name, code, selectors) => {
      const result = await check(fixture(`scenes/${name}`), "--workers", "4");

      expect(result.findings.map((one) => one.code)).toEqual(selectors.map(() => code));
      expect(result.findings.map((one) => one.selector).sort()).toEqual([...selectors].sort());
      for (const found of result.findings) expect(found.file).toMatch(/^bad\//);
    },
  );
});

describe("reel check: the scaffold", () => {
  test("reel init in portrait, 1080×1920, passes with no findings", async () => {
    const dir = await mkdtemp(join(tmpdir(), "reel-test-"));
    await initProject(dir);
    const config = join(dir, "reel.json");
    const json = JSON.parse(await readFile(config, "utf8"));
    await writeFile(config, JSON.stringify({ ...json, width: 1080, height: 1920 }));

    const result = await check(dir);

    expect(result.findings).toEqual([]);
  });
});

describe("read time", () => {
  const context: CheckContext = {
    width: 320,
    height: 180,
    fps: 20,
    total: 80,
    modules: [],
    root: true,
  };
  const text = {
    key: "m .t",
    file: "scene.html",
    selector: ".t",
    text: "Hi",
    rect: { x: 0, y: 0, w: 1, h: 1 },
  };
  const frames = (shown: number[]) =>
    [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((t, i) => ({
      t,
      hash: String(i),
      data: { texts: shown.includes(t) ? [text] : [] } satisfies ReadData,
    }));
  const brief = (shown: number[]) => readTimeCheck(context).sequence!(frames(shown), []);

  test("a line is reported only when even its longest possible extent is too short", () => {
    // One word needs 0.6 s. Seen at 1 and 1.25 s it showed between 0.25 s and 0.75 s: maybe enough.
    expect(brief([1, 1.25])).toEqual([]);
    // Seen at 1 s only, it showed under 0.5 s whatever happened between samples.
    expect(brief([1])).toEqual([expect.objectContaining({ code: "line_too_brief", t: 1 })]);
  });

  test("a line on screen from frame 0 cannot have started earlier", () => {
    expect(brief([0])).toEqual([expect.objectContaining({ code: "line_too_brief", t: 0 })]);
  });

  test("words are counted as a reader counts them", () => {
    expect(countWords("Ships at noon")).toBe(3);
    expect(countWords("1,250,000 users")).toBe(2);
    expect(countWords("3.14")).toBe(1);
    expect(countWords("🚀 Launch")).toBe(2);
    expect(countWords("今日は良い天気です")).toBeGreaterThan(2);
    expect(countWords("—")).toBe(1);
  });
});
