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
    expect(run.stdout.split("\n")[0]).toBe("f0-59 · 0.00-1.97s · 8 elements, 7 change");
    // Still: one line over the whole range.
    expect(blocks.get("src/video.tsx:13 div · intro")).toEqual([
      "f0-59   x 0 y 0 w 640 h 360 opacity 1",
    ]);
    // An overshoot is two moves: out to its turn, back to rest.
    expect(blocks.get("src/video.tsx:43 div · intro")).toEqual([
      "f0-10   x 300 y 120 w 40 h 40 opacity 1",
      "f10-19  x 300→491→520",
      "f19-25  x 520→509→500",
    ]);
    // Six pixels over the clip move a fraction a frame: one move, not many.
    expect(blocks.get("src/video.tsx:53 span · intro")).toEqual([
      "f0      x 40 y 300 w 20 h 20 opacity 1",
      "f0-59   x 40→43→46",
    ]);
    expect(blocks.get("src/video.tsx:64 i · intro")).toEqual([
      "f0-49   x 600 y 20 w 10 h 10 opacity 1",
      "f50     gone",
    ]);
    const title = blocks.get('src/video.tsx:14 h1 · intro · "Title"')!;
    expect(title[1]).toMatch(/^f1-15 +y 73→44→40 {2}opacity 0\.19→0\.9→1$/);
  });

  test("names each element of a list by its place, whatever order they show in", async () => {
    const root = await fixtureProject("motion");

    const run = await reelIn(root, "inspect", "--range", "0-59", "--source", "src/video.tsx:28");

    expect(run.code, run.stdout + run.stderr).toBe(0);
    const heads = [...blocksOf(run.stdout).keys()];
    // The last item shows first.
    expect(heads).toEqual([
      'src/video.tsx:28#3 p · intro · "three"',
      'src/video.tsx:28#2 p · intro · "two"',
      'src/video.tsx:28#1 p · intro · "one"',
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
    expect(byKey.get("src/video.tsx:64")).toEqual({
      key: "src/video.tsx:64",
      clip: "intro",
      source: "src/video.tsx:64",
      tag: "i",
      runs: [{ from: 40, to: 49, rect: { x: 600, y: 20, w: 10, h: 10 }, opacity: 1 }],
    });
    expect(byKey.get("src/video.tsx:28#1")).toMatchObject({
      runs: [{ from: 40, to: 59, opacity: 1, text: "one" }],
    });
    // The drift: whole pixels, each run as long as the rounding holds.
    const drift = byKey.get("src/video.tsx:53") as { runs: { from: number; to: number }[] };
    expect(drift.runs.length).toBeGreaterThan(1);
    expect(drift.runs[0]!.from).toBe(40);
    expect(drift.runs.at(-1)!.to).toBe(59);
  });

  test("splitting the range across browsers changes nothing", async () => {
    const root = await fixtureProject("eyes");

    const range = (workers: string) =>
      reelIn(root, "inspect", "--range", "0-179", "--workers", workers, "--json");
    const [one, two] = await Promise.all([range("1"), range("2")]);

    expect(two.code, two.stdout + two.stderr).toBe(0);
    expect(JSON.parse(two.stdout)).toEqual(JSON.parse(one.stdout));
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
    expect(JSON.parse(run.stdout).error).toBe('--range 95 lies past the last frame of "bars", 89');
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
