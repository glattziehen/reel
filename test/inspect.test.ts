import { describe, expect, test } from "vitest";
import { fixtureProject, reel, reelIn } from "./reel.ts";

describe("reel inspect", () => {
  test("names each element's clip, file and line, with inline text folded in", async () => {
    const root = await fixtureProject("eyes");

    const run = await reelIn(root, "inspect", "--at", "30", "--json");

    expect(run.code, run.stdout + run.stderr).toBe(0);
    expect(JSON.parse(run.stdout)).toEqual({
      frame: 30,
      seconds: 1,
      elements: [
        {
          clip: "intro",
          source: "src/scenes/title.tsx:3",
          tag: "div",
          rect: { x: 0, y: 0, w: 640, h: 360 },
          opacity: 1,
          z: 0,
        },
        {
          clip: "intro",
          source: "src/scenes/title.tsx:4",
          tag: "h1",
          text: "Costs rise every year",
          rect: { x: 40, y: 40, w: 560, h: 55 },
          opacity: 1,
          z: 1,
        },
      ],
      findings: [],
    });
  });

  test("the text view names file and line and collapses like rows", async () => {
    const root = await fixtureProject("eyes");

    const run = await reelIn(root, "inspect", "--at", "100");

    expect(run.code, run.stdout + run.stderr).toBe(0);
    const lines = run.stdout.trimEnd().split("\n");
    expect(lines[0]).toBe("f100 · 3.33s · bars · 13 elements, back to front");
    // Six bars of six heights from one line each keep a row; six equal dots share one.
    expect(lines.filter((line) => line.includes("src/scenes/bars.tsx:10 "))).toHaveLength(6);
    expect(lines.at(-1)).toMatch(
      /^7-12 +bars +src\/scenes\/bars\.tsx:25 ×6 +span +62 +20 +466 +16 +1$/,
    );
  });

  test("a negative frame counts from the end of the video or the clip; the dump names it resolved", async () => {
    const root = await fixtureProject("eyes");

    const video = await reelIn(root, "inspect", "--at", "-1", "--json");
    const clip = await reelIn(root, "inspect", "--scene", "credits", "--at", "-1", "--json");

    expect(video.code, video.stdout + video.stderr).toBe(0);
    expect(JSON.parse(video.stdout)).toMatchObject({ frame: 179, seconds: 5.967 });
    expect(JSON.parse(clip.stdout)).toMatchObject({ frame: 29, seconds: 0.967 });
  });

  test("--scene counts the frame from the clip's first and names the clip's elements", async () => {
    const root = await fixtureProject("eyes");

    const run = await reelIn(root, "inspect", "--scene", "credits", "--at", "5", "--json");

    expect(run.code, run.stdout + run.stderr).toBe(0);
    const dump = JSON.parse(run.stdout);
    expect(dump).toMatchObject({ frame: 5, seconds: 0.167 });
    expect(
      dump.elements.map((element: { clip: string; source: string }) => [
        element.clip,
        element.source,
      ]),
    ).toEqual([
      ["outro", "src/video.tsx:18"],
      ["credits", "src/video.tsx:20"],
    ]);
  });

  test("needs --at or --range, not both", async () => {
    const [neither, both] = await Promise.all([
      reel("inspect", "--json"),
      reel("inspect", "--at", "0", "--range", "0-5", "--json"),
    ]);

    for (const run of [neither, both]) {
      expect(run.code).toBe(2);
      expect(JSON.parse(run.stdout)).toEqual({
        error: "reel inspect needs --at <f> or --range <a-b>",
      });
    }
  });

  test("--source keeps the rows one file or line drew, with their paint order", async () => {
    const root = await fixtureProject("eyes");

    const run = await reelIn(root, "inspect", "--at", "30", "--source", "src/scenes/title.tsx:4");

    expect(run.code, run.stdout + run.stderr).toBe(0);
    const lines = run.stdout.trimEnd().split("\n");
    expect(lines[0]).toBe("f30 · 1.00s · intro · 1 element, back to front");
    expect(lines[2]).toMatch(/^1 +intro +src\/scenes\/title\.tsx:4 +h1 /);
  });
});

describe("reel inspect, edge cases of the probe", () => {
  test("lists nothing a wipe still clips away, and what it reveals", async () => {
    const root = await fixtureProject("probe-edges");

    const [start, middle] = await Promise.all(
      ["20", "25"].map(async (at) =>
        JSON.parse((await reelIn(root, "inspect", "--at", at, "--json")).stdout),
      ),
    );

    const clips = (dump: { elements: { clip: string }[] }) =>
      dump.elements.map((element) => element.clip);
    expect(clips(start)).not.toContain("in");
    expect(clips(middle)).toContain("in");
  });

  test("keeps the text of an inline element whose parent has no box", async () => {
    const root = await fixtureProject("probe-edges");

    const run = await reelIn(root, "inspect", "--at", "0", "--json");

    const texts = JSON.parse(run.stdout).elements.map((element: { text?: string }) => element.text);
    expect(texts).toContain("Boxless parent");
  });

  test("folds in only the inline text that shows", async () => {
    const root = await fixtureProject("probe-edges");

    const run = await reelIn(root, "inspect", "--at", "0", "--json");

    const texts = JSON.parse(run.stdout).elements.map((element: { text?: string }) => element.text);
    expect(texts).toContain("Shown");
    expect(texts.join(" ")).not.toContain("Clipped");
  });

  test("measures inset() clip paths in the element's own box, transforms applied", async () => {
    const root = await fixtureProject("probe-edges");

    const run = await reelIn(root, "inspect", "--at", "0", "--json");

    const boxes = JSON.parse(run.stdout).elements.filter(
      (element: { rect: { y: number; h: number } }) =>
        element.rect.y >= 100 && element.rect.h <= 40,
    );
    // The first is clipped to nothing; the scaled one shows, as a 20 px box.
    expect(boxes).toHaveLength(1);
    expect(boxes[0].rect).toMatchObject({ w: 20, h: 20 });
  });
});

describe("reel inspect --range", () => {
  test("prints each element's changes: where it shows, its moves, where it leaves", async () => {
    const root = await fixtureProject("motion");

    const run = await reelIn(root, "inspect", "--range", "0-59");

    expect(run.code, run.stdout + run.stderr).toBe(0);
    const blocks = blocksOf(run.stdout);
    expect(run.stdout.split("\n")[0]).toBe("f0-59 · 0.00-1.97s · 74 elements, 72 change");
    // Still: one line over the whole range.
    expect(blocks.get("src/video.tsx:14 div · intro")).toEqual([
      "f0-59   x 0 y 0 w 640 h 360 opacity 1",
    ]);
    // An overshoot is two moves: out to its turn, back to rest.
    expect(blocks.get("src/video.tsx:44 div · intro")).toEqual([
      "f0-10   x 300 y 120 w 40 h 40 opacity 1",
      "f10-19  x 300→491→520",
      "f19-25  x 520→509→500",
    ]);
    // Six pixels over the clip move a fraction a frame: one move, not many.
    expect(blocks.get("src/video.tsx:54 span · intro")).toEqual([
      "f0      x 40 y 300 w 20 h 20 opacity 1",
      "f0-59   x 40→43→46",
    ]);
    expect(blocks.get("src/video.tsx:65 i · intro")).toEqual([
      "f0-49   x 600 y 20 w 10 h 10 opacity 1",
      "f50     gone",
    ]);
    const title = blocks.get('src/video.tsx:15 h1 · intro · "Title"')!;
    expect(title[1]).toMatch(/^f1-15 +y 73→44→40 {2}opacity 0\.19→0\.9→1$/);
  });

  test("names each element of a list by its place, whatever order they show in", async () => {
    const root = await fixtureProject("motion");

    const run = await reelIn(root, "inspect", "--range", "0-59", "--source", "src/video.tsx:29");

    expect(run.code, run.stdout + run.stderr).toBe(0);
    const heads = [...blocksOf(run.stdout).keys()];
    // The last item shows first.
    expect(heads).toEqual([
      'src/video.tsx:29#3 p · intro · "three"',
      'src/video.tsx:29#2 p · intro · "two"',
      'src/video.tsx:29#1 p · intro · "one"',
    ]);
  });

  test("--json lists runs of equal values per element", async () => {
    const root = await fixtureProject("motion");

    const run = await reelIn(root, "inspect", "--range", "40-59", "--json");

    expect(run.code, run.stdout + run.stderr).toBe(0);
    const dump = JSON.parse(run.stdout);
    expect(dump).toMatchObject({ from: 40, to: 59, fps: 30, findings: [] });
    const byKey = new Map(
      dump.elements.map((element: { key: string }) => [element.key, element] as const),
    );
    expect(byKey.get("src/video.tsx:65")).toEqual({
      key: "src/video.tsx:65",
      clip: "intro",
      source: "src/video.tsx:65",
      tag: "i",
      runs: [{ from: 40, to: 49, rect: { x: 600, y: 20, w: 10, h: 10 }, opacity: 1 }],
    });
    expect(byKey.get("src/video.tsx:29#1")).toMatchObject({
      runs: [{ from: 40, to: 59, opacity: 1, text: "one" }],
    });
    // The drift: whole pixels, each run as long as the rounding holds.
    const drift = byKey.get("src/video.tsx:54") as { runs: { from: number; to: number }[] };
    expect(drift.runs.length).toBeGreaterThan(1);
    expect(drift.runs[0]!.from).toBe(40);
    expect(drift.runs.at(-1)!.to).toBe(59);
  });

  test("a negative end counts from the end; the dump names the range resolved", async () => {
    const root = await fixtureProject("motion");

    const ends = await reelIn(root, "inspect", "--range", "-20--1", "--json");
    const same = await reelIn(root, "inspect", "--range", "40-59", "--json");

    expect(ends.code, ends.stdout + ends.stderr).toBe(0);
    expect(JSON.parse(ends.stdout)).toEqual(JSON.parse(same.stdout));
  });

  test("follows each DOM node: a removed list item hands nothing to the next", async () => {
    const root = await fixtureProject("motion");

    const run = await reelIn(root, "inspect", "--range", "30-50", "--source", "src/video.tsx:80");

    expect(run.code, run.stdout + run.stderr).toBe(0);
    expect([...blocksOf(run.stdout)]).toEqual([
      [
        'src/video.tsx:80#1 b · intro · "a"',
        ["f30-39  x 40 y 250 w 30 h 20 opacity 1", "f40     gone"],
      ],
      ['src/video.tsx:80#2 b · intro · "b"', ["f30-50  x 100 y 250 w 30 h 20 opacity 1"]],
    ]);
  });

  test("a move keeps a text that shows for one frame", async () => {
    const root = await fixtureProject("motion");

    const run = await reelIn(root, "inspect", "--range", "25-45", "--source", "src/video.tsx:96");

    expect(run.code, run.stdout + run.stderr).toBe(0);
    expect(blocksOf(run.stdout).get('src/video.tsx:96 u · intro · "A"')).toEqual([
      "f25-30  x 400 y 330 w 30 h 20 opacity 1",
      'f30-40  x 400→410→420  text "A", f35 "B", f36 "A"',
    ]);
  });

  test("prints a value that rounding returns to where it started", async () => {
    const root = await fixtureProject("motion");

    const run = await reelIn(root, "inspect", "--range", "0-8", "--source", "src/video.tsx:110");

    expect(run.code, run.stdout + run.stderr).toBe(0);
    expect(blocksOf(run.stdout).get("src/video.tsx:110 s · intro")).toEqual([
      "f0    x 200 y 20 w 10 h 10 opacity 1",
      "f0-5  x 200→200→201  w 10→11→10",
    ]);
  });

  test("alike elements that come back in different places do not share a block", async () => {
    const root = await fixtureProject("motion");

    const run = await reelIn(root, "inspect", "--range", "35-50", "--source", "src/video.tsx:122");

    expect(run.code, run.stdout + run.stderr).toBe(0);
    expect([...blocksOf(run.stdout)]).toEqual([
      [
        "src/video.tsx:122#1 q · intro",
        [
          "f35-39  x 300 y 330 w 10 h 10 opacity 1",
          "f40     gone",
          "f45-50  x 300 y 330 w 10 h 10 opacity 1",
        ],
      ],
      [
        "src/video.tsx:122#2 q · intro",
        [
          "f35-39  x 320 y 330 w 10 h 10 opacity 1",
          "f40     gone",
          "f45-50  x 420 y 330 w 10 h 10 opacity 1",
        ],
      ],
    ]);
  });

  test("names later nodes in one place b to z, then aa", async () => {
    const root = await fixtureProject("motion");

    const run = await reelIn(
      root,
      "inspect",
      "--range",
      "0-27",
      "--source",
      "src/video.tsx:136",
      "--json",
    );

    expect(run.code, run.stdout + run.stderr).toBe(0);
    const keys = JSON.parse(run.stdout).elements.map((element: { key: string }) => element.key);
    expect(keys.slice(0, 2)).toEqual(["src/video.tsx:136#1", "src/video.tsx:136#1b"]);
    expect(keys.slice(-3)).toEqual([
      "src/video.tsx:136#1z",
      "src/video.tsx:136#1aa",
      "src/video.tsx:136#1ab",
    ]);
  });

  test("a range end too large to be a frame is a usage error", async () => {
    const run = await reel("inspect", "--range", `${"9".repeat(400)}-${"9".repeat(400)}`, "--json");

    expect(run.code).toBe(2);
    expect(JSON.parse(run.stdout).error).toMatch(/^--range ends must be safe integers/);
  });

  test("--scene counts from the clip's first frame; like elements share a block", async () => {
    const root = await fixtureProject("eyes");

    const run = await reelIn(root, "inspect", "--scene", "bars", "--range", "0-20");

    expect(run.code, run.stdout + run.stderr).toBe(0);
    const blocks = blocksOf(run.stdout);
    // Six dots that only fade in, each in its own place.
    expect(blocks.get("src/scenes/bars.tsx:25#1-6 span ×6 · bars")).toEqual([
      "f1     x 62…512 y 20 w 16 h 16 opacity 0.13",
      "f1-15  opacity 0.13→0.78→1",
    ]);
  });

  test("--clip keeps the elements of a clip and the clips inside it", async () => {
    const root = await fixtureProject("eyes");

    const [outro, unknown] = await Promise.all([
      reelIn(root, "inspect", "--range", "150-179", "--clip", "outro", "--json"),
      reelIn(root, "inspect", "--range", "150-179", "--clip", "nope", "--json"),
    ]);

    expect(outro.code, outro.stdout + outro.stderr).toBe(0);
    const keys = JSON.parse(outro.stdout).elements.map((element: { key: string }) => element.key);
    expect(keys).toEqual(["src/video.tsx:18", "src/video.tsx:20"]);
    expect(unknown.code).toBe(2);
    expect(JSON.parse(unknown.stdout).error).toMatch(/^no clip is named "nope"/);
  });

  test("a range past the scope's last frame is an error", async () => {
    const root = await fixtureProject("eyes");

    const run = await reelIn(root, "inspect", "--scene", "bars", "--range", "80-95", "--json");

    expect(run.code).toBe(2);
    expect(JSON.parse(run.stdout).error).toBe(
      '--range 80-95 ends after the last frame of "bars", 89',
    );
  });
});

/** The text view's blocks: each heading with its indented lines, unindented. */
function blocksOf(stdout: string): Map<string, string[]> {
  const blocks = new Map<string, string[]>();
  let lines: string[] = [];
  for (const line of stdout.trimEnd().split("\n").slice(1)) {
    if (line.startsWith("  ")) lines.push(line.slice(2));
    else blocks.set(line, (lines = []));
  }
  return blocks;
}
