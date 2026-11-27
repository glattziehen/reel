import { describe, expect, test } from "vitest";
import { fixture, reel } from "./reel.ts";

// Scenes from the review of slice 5, each reproducing one finding of it
// (`test/fixtures/review/<n>-…`, n the finding's number). Good scenes must
// stay free of findings; bad ones yield exactly the finding the fix adds.

type Found = {
  code: string;
  file?: string;
  selector?: string;
  time?: [number, number];
  message: string;
};

const check = async (name: string, ...args: string[]) => {
  const result = await reel(
    "check",
    fixture(`review/${name}`),
    ...args,
    "--workers",
    "2",
    "--json",
  );
  const json = JSON.parse(result.stdout) as { findings: Found[] };
  return json.findings.filter((one) => one.code !== "reel_outdated");
};

const located = ({ code, file, selector, time }: Found) => ({ code, file, selector, time });

describe.concurrent("reel check on the review's scenes", () => {
  test("1: a strip above a title touches no letter; a child covering its own heading hides it", async () => {
    const found = await check("1-overlay");

    // Chapters: good 0–2 s, bad 2–4 s (30 fps).
    expect(found.map(located)).toEqual([
      { code: "text_occluded", file: "bad/scene.html", selector: "h1", time: [2, 2 + 59 / 30] },
    ]);
    expect(found[0]!.message).toMatch(/hidden under h1 > span\.sticker|hidden under \.sticker/);
  });

  test("2: tight leading on display type fits; lines whose ink collides overlap", async () => {
    const found = await check("2-leading");

    expect(found.map(located)).toEqual([
      { code: "text_overlap", file: "bad/scene.html", selector: ".tight", time: [2, 2 + 59 / 30] },
    ]);
    expect(found[0]!.message).toMatch(/lines of "ABCDEFGHI ABCDEFGHJ" overlap each other/);
  });

  test("3: an important inline fill and a background clipped to the text are measured as shown", async () => {
    expect(await check("3-cascade")).toEqual([]);
  });

  test("4: overflow-x: clip leaves a caption below its strip whole", async () => {
    expect(await check("4-clip-axis")).toEqual([]);
  });

  test("5: a large grey number is held to 3:1, its small units to 4.5:1", async () => {
    expect(await check("5-sizes")).toEqual([]);
  });

  test("6: a blur entrance and a declared cross-fade to a white chapter are transitions", async () => {
    expect(await check("6-transitions")).toEqual([]);
  });

  test("7: a scene that reacts to writes on its DOM stays deterministic while it is measured", async () => {
    expect(await check("7-observer")).toEqual([]);
  });

  test("8: letters that vanish into a stripe of their own colour are low contrast", async () => {
    const found = await check("8-vanish");

    expect(found.map(located)).toEqual([
      { code: "low_contrast", file: "bad/scene.html", selector: "h1", time: [0, 59 / 30] },
    ]);
    // The stripe covers the middle letters, not the whole word.
    expect(found[0]!.message).toMatch(/minimum 3:1 for its 140 px text/);
  });

  test("9: live text under a pixel-identical still is judged the same in a sweep and a cold --at run", async () => {
    const [sweep, cold] = await Promise.all([
      check("9-still"),
      check("9-still", "--at", "1.2,1.5,1.8"),
    ]);

    expect(sweep.map(located)).toEqual([
      { code: "text_occluded", file: "scene.html", selector: "h1", time: [1, 1.9] },
    ]);
    expect(cold.map(located)).toEqual([
      { code: "text_occluded", file: "scene.html", selector: "h1", time: [1.2, 1.8] },
    ]);
  });

  test("10: text squashed by scaleY or pushed back in perspective is measured as projected", async () => {
    const found = await check("10-projected");

    expect(found.map(located)).toEqual([
      { code: "text_too_small", file: "bad/scene.html", selector: ".squash", time: [0, 59 / 30] },
      { code: "text_too_small", file: "bad/scene.html", selector: ".tilt", time: [0, 59 / 30] },
    ]);
    expect(found[0]!.message).toMatch(/font size 10(\.\d)? px on screen/);
  });

  test("11: an opt-out on a span covers that span's words", async () => {
    expect(await check("11-span-optout")).toEqual([]);
  });

  test("12: two mounts of one module and two assertions on one selector keep their own findings", async () => {
    const found = await check("12-identity");

    // caption 0–2 s, caption#2 2–4 s, card 4–6 s.
    expect(found.map(located)).toEqual([
      {
        code: "clipped_by_ancestor",
        file: "caption/scene.html",
        selector: ".caption",
        time: [0, 59 / 30],
      },
      {
        code: "clipped_by_ancestor",
        file: "caption/scene.html",
        selector: ".caption",
        time: [2, 2 + 59 / 30],
      },
      { code: "expect_failed", file: "card/scene.js", selector: ".card", time: [4, 4 + 59 / 30] },
      { code: "expect_failed", file: "card/scene.js", selector: ".card", time: [4, 4 + 59 / 30] },
    ]);
    expect(
      found
        .slice(2)
        .map((one) => one.message)
        .sort(),
    ).toEqual([
      expect.stringMatching(/^\{"keepsMoving"/),
      expect.stringMatching(/^\{"staysInFrame"/),
    ]);
  });

  test("13: <br> separates words for read time; a hidden data-hold marker silences nothing", async () => {
    const found = await check("13-timing");

    // brief 0–3 s, hold 3–8 s.
    expect(found.map(located)).toEqual([
      { code: "line_too_brief", file: "brief/scene.html", selector: "h1", time: [1, 52 / 30] },
      { code: "dead_stretch", file: undefined, selector: undefined, time: [3, 3 + 149 / 30] },
    ]);
    expect(found[0]!.message).toMatch(/"Plan Ship Learn Repeat" .* 4 words need 1\.28 s/);
  });

  test("14: a shape turned through the rotate property keeps moving", async () => {
    expect(await check("14-rotate")).toEqual([]);
  });

  test("15: a pulse in step with the samples is caught moving between them", async () => {
    expect(await check("15-pulse")).toEqual([]);
  });

  test("16: a frame of a thousand spans checks with no findings", async () => {
    expect(await check("16-spans")).toEqual([]);
  });
});
