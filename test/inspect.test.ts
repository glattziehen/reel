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

  test("needs --at", async () => {
    const run = await reel("inspect", "--json");

    expect(run.code).toBe(2);
    expect(JSON.parse(run.stdout)).toEqual({ error: "reel inspect needs --at <f>" });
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
