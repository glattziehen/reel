import fs from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { beforeAll, describe, expect, test } from "vitest";
import type { Finding } from "../src/checks/findings.ts";
import { loopFrameAt } from "../src/runtime/frames.ts";
import {
  captureSequence,
  colourAnimation,
  gif,
  nearest,
  renderJson,
  solidGif,
  writeAudioMix,
} from "./media.ts";
import { fixtureProject, pixel, reelIn, solidPng, videoFrame, withWorkers } from "./reel.ts";

/** Runs `work` while the server's reads of files matching `pattern` take 300 ms longer. */
async function withSlowReads<T>(pattern: RegExp, work: () => Promise<T>): Promise<T> {
  const original = fs.createReadStream;
  fs.createReadStream = ((path: string, ...rest: never[]) => {
    if (!pattern.test(String(path))) return original(path, ...rest);
    const delayed = new PassThrough();
    setTimeout(() => original(path, ...rest).pipe(delayed), 300);
    return delayed;
  }) as typeof fs.createReadStream;
  syncBuiltinESMExports();
  try {
    return await work();
  } finally {
    fs.createReadStream = original;
    syncBuiltinESMExports();
  }
}

describe("media findings", () => {
  test("a <video> or <audio> that appears after boot, changes its src, muted or data-volume, or leaves the tree, is media_added_late at its line", async () => {
    const root = await fixtureProject("media-late");

    const { code, json } = await renderJson(root);

    expect(code).toBe(1);
    const late = (line: number, message: string) =>
      expect.objectContaining({
        code: "media_added_late",
        severity: "error",
        file: "src/video.tsx",
        line,
        message: expect.stringContaining(message),
        fix: expect.stringContaining("<Clip start={…} frames={…}>"),
      });
    expect(json.findings).toEqual(
      expect.arrayContaining([
        late(5, "appeared after the video mounted"),
        late(
          10,
          'changed its src, muted, data-volume, data-loudness, data-speed, loop or (on a <video>) data-hold after the video mounted, but plays on as at boot, with src="/a.wav"',
        ),
        late(
          15,
          "changed its src, muted, data-volume, data-loudness, data-speed, loop or (on a <video>) data-hold",
        ),
        late(
          20,
          "changed its src, muted, data-volume, data-loudness, data-speed, loop or (on a <video>) data-hold",
        ),
        late(25, "left the tree after the video mounted"),
      ]),
    );
    expect(json.findings.filter((finding) => finding.code === "media_added_late")).toHaveLength(5);
  });

  test("media present from boot are not media_added_late", async () => {
    const root = await fixtureProject("audio-mix");
    await writeAudioMix(root);

    const { code, json } = await renderJson(root);

    expect(code).toBe(0);
    expect(json.findings).toEqual([]);
  });

  test("a fragment that is not a time range is timeline_invalid at its line", async () => {
    const root = await fixtureProject("media-fragment");

    const { code, json } = await renderJson(root);

    expect(code).toBe(1);
    expect(json.findings).toEqual([
      expect.objectContaining({
        code: "timeline_invalid",
        file: "src/video.tsx",
        line: 7,
        message: expect.stringContaining("#t=soon"),
      }),
    ]);
  });

  test("a data-volume whose frames do not rise, a data-loudness that is no LUFS, and loop on a <video>, are timeline_invalid at their line", async () => {
    const [volume, loudness, loop] = await Promise.all([
      renderJson(await fixtureProject("media-volume")),
      renderJson(await fixtureProject("media-loudness")),
      renderJson(await fixtureProject("media-loop")),
    ]);

    expect(volume.code).toBe(1);
    expect(volume.json.findings).toEqual([
      expect.objectContaining({
        code: "timeline_invalid",
        file: "src/video.tsx",
        line: 8,
        message: expect.stringContaining('data-volume="0:1 15:1 10:0"'),
      }),
    ]);
    expect(loudness.code).toBe(1);
    expect(loudness.json.findings).toEqual([
      expect.objectContaining({
        code: "timeline_invalid",
        file: "src/video.tsx",
        line: 8,
        message: expect.stringContaining('data-loudness="loud"'),
      }),
    ]);
    expect(loop.code).toBe(1);
    expect(loop.json.findings).toEqual([
      expect.objectContaining({
        code: "timeline_invalid",
        file: "src/video.tsx",
        line: 8,
        message: expect.stringContaining("reel loops sound, not footage"),
      }),
    ]);
  });

  test("a <video> with <source> children and no src is timeline_invalid", async () => {
    const root = await fixtureProject("media-source");

    const { code, json } = await renderJson(root);

    expect(code).toBe(1);
    expect(json.findings).toEqual([
      expect.objectContaining({
        code: "timeline_invalid",
        fix: "put the file in the <video>'s src and remove its <source> children",
      }),
    ]);
  });
});

describe("images", () => {
  test("an <img> and a CSS background are decoded before the first frame that shows them", async () => {
    const root = await fixtureProject("images");
    await writeFile(join(root, "src/red.png"), await solidPng([255, 0, 0]));
    await writeFile(join(root, "src/green.png"), await solidPng([0, 255, 0]));

    const [straight, , again] = await withSlowReads(/\.png$/, () =>
      captureSequence(root, [13, 6, 13]),
    );

    expect(await pixel(straight!, 80, 90)).toEqual([255, 0, 0]);
    expect(await pixel(straight!, 240, 90)).toEqual([0, 255, 0]);
    expect(again!.equals(straight!)).toBe(true);
  });

  test("a missing or undecodable image is a finding at its line, and the render still finishes", async () => {
    const root = await fixtureProject("images-broken");

    const { code, json } = await renderJson(root);

    expect(code).toBe(1);
    const at = (line: number) => ({ file: "src/video.tsx", line, clip: "card" });
    expect(json.findings).toHaveLength(3);
    expect(json.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "missing_file",
          ...at(7),
          message: expect.stringContaining("gone.png"),
        }),
        expect.objectContaining({
          code: "media_unreadable",
          ...at(8),
          message: expect.stringContaining("broken.png"),
        }),
        expect.objectContaining({
          code: "missing_file",
          ...at(9),
          message: expect.stringContaining("nothing.png"),
        }),
      ]),
    );
  });

  test("finds broken candidates where the browser selected them, images from adopted sheets, later frames and unquoted custom properties, animated SVGs and CSS images and SVG references, inlined ones too", async () => {
    const root = await fixtureProject("image-checks");
    await writeFile(join(root, "public/ok.png"), await solidPng([0, 0, 255]));
    await gif(join(root, "public/spin.gif"), 3);
    await gif(join(root, "public/still.gif"), 1);
    const pulse = await readFile(join(root, "public/pulse.svg"), "utf8");
    await writeFile(join(root, "public/pulse16.svg"), Buffer.from(`\ufeff${pulse}`, "utf16le"));

    const { code, json } = await renderJson(root, "--workers", "1");

    expect(code).toBe(1);
    const found = json.findings.map((finding) => [
      finding.code,
      finding.message.split(" ").slice(0, 3).join(" "),
    ]);
    expect(found.sort()).toEqual(
      [
        ["animated_image", "CSS image spin.gif"],
        ["animated_image", "CSS image pulse.svg"],
        ["animated_image", "image pulse16.svg is"],
        ["image_external_resource", "SVG image logo.svg"],
        ["image_external_resource", "SVG image inlined"],
        ["missing_file", "CSS image missing-c.png"],
        ["missing_file", "CSS image missing-d.png"],
        ["missing_file", "CSS image missing-e.png"],
        ["missing_file", "image missing-a.png does"],
        ["missing_file", "image missing-b.png does"],
      ].sort(),
    );
  });
});

describe("animated images", () => {
  const RED: [number, number, number] = [255, 0, 0];
  const LIME: [number, number, number] = [0, 255, 0];
  const BLUE: [number, number, number] = [0, 0, 255];
  const YELLOW: [number, number, number] = [255, 255, 0];
  const BLACK: [number, number, number] = [0, 0, 0];
  const SPIN = [
    { rgb: RED, delay: 10 },
    { rgb: LIME, delay: 20 },
    { rgb: BLUE, delay: 30 },
    { rgb: YELLOW, delay: 40 },
  ];
  let root: string;

  beforeAll(async () => {
    root = await fixtureProject("animated-image");
    await mkdir(join(root, "public"));
    await writeFile(join(root, "public/spin.gif"), solidGif(8, 8, SPIN));
    await writeFile(
      join(root, "public/blink.gif"),
      solidGif(8, 8, [
        { rgb: RED, delay: 1 },
        { rgb: LIME, delay: 20 },
      ]),
    );
    await Promise.all(
      ["apng", "webp", "avif"].map((format) =>
        colourAnimation(join(root, `public/spin.${format}`)),
      ),
    );
    // An AVIF sequence may name avis only among its compatible brands, after a major brand of mif1.
    const avif = await readFile(join(root, "public/spin.avif"));
    avif.write("mif1", 8, "latin1");
    await writeFile(join(root, "public/spin.avif"), avif);
  });

  test("loop, or play once and hold, from their clip's first frame, each frame shown for its delay", () => {
    const pts = [0, 0.1, 0.3, 0.6];
    const at = (frame: number, hold: boolean) => loopFrameAt(pts, 1, frame / 10, hold);

    expect([0, 1, 2, 3, 5, 6, 9, 10, 13, 29].map((frame) => at(frame, false))).toEqual([
      0, 1, 1, 2, 2, 3, 3, 0, 2, 3,
    ]);
    expect([0, 9, 10, 25].map((frame) => at(frame, true))).toEqual([0, 3, 3, 3]);
  });

  test("a rendered <img> shows the GIF, APNG, WebP or AVIF frame for each video frame, with no animated_image", async () => {
    const { code, json } = await renderJson(root);

    expect(code).toBe(0);
    expect(json.findings).toEqual([]);
    const out = join(root, "out.mp4");
    // Frame of the loop in tenths of a second: red 0, lime 1–2, blue 3–5, yellow 6–9.
    const spin = (tenth: number) => SPIN[[0, 1, 1, 2, 2, 2, 3, 3, 3, 3][tenth % 10]!]!.rgb;
    const frames = [0, 1, 2, 3, 5, 6, 9, 10, 12, 16, 20, 29];
    const shown = await Promise.all(
      frames.map(async (frame) => {
        const png = await videoFrame(out, frame);
        return Promise.all(
          [
            [80, 45],
            [240, 45],
            [80, 135],
            [186, 135],
            [239, 135],
            [292, 135],
          ].map(([x, y]) => pixel(png, x!, y!)),
        );
      }),
    );

    const colours = [RED, LIME, BLUE, YELLOW, BLACK];
    expect(
      shown.map((pixels) => pixels.map((rgb) => colours[nearest(rgb, colours).index])),
    ).toEqual(
      frames.map((frame) => [
        spin(frame),
        frame < 5 ? BLACK : frame - 5 >= 10 ? YELLOW : spin(frame - 5),
        // blink.gif's 0.01 s red shows for 0.1 s: a 0.3 s loop.
        frame % 3 === 0 ? RED : LIME,
        ...Array(3).fill([RED, LIME, BLUE, YELLOW][frame % 4]),
      ]),
    );
  });

  test("reel check finds no animated_image, and the stepped frames are the same on every seek path", async () => {
    const result = await reelIn(root, "check", ...withWorkers(["--json"]));
    const codes = (JSON.parse(result.stdout).findings as Finding[]).map((one) => one.code);

    expect(result.code, result.stdout).toBe(0);
    expect(codes).not.toContain("animated_image");
    expect(codes).not.toContain("nondeterministic_frame");
  });

  test("an <img> that switches files shows the new one's frame, a <picture> the candidate the browser picked, and a 2x candidate keeps its size, also when it changes density", async () => {
    // Each file holds its first colour for 1 s: frames 4 and 5 show frame 0 of each.
    const switching = await fixtureProject("animated-image-switch");
    const a = [
      { rgb: RED, delay: 100 },
      { rgb: LIME, delay: 100 },
    ];
    const b = [
      { rgb: BLUE, delay: 100 },
      { rgb: YELLOW, delay: 100 },
    ];
    await mkdir(join(switching, "public"));
    await writeFile(join(switching, "public/a.gif"), solidGif(8, 8, a));
    await writeFile(join(switching, "public/b.gif"), solidGif(8, 8, b));
    await writeFile(join(switching, "public/b2x.gif"), solidGif(16, 16, b));

    const { code } = await renderJson(switching, "--workers", "1");

    expect(code).toBe(0);
    const colours = [RED, LIME, BLUE, YELLOW, BLACK];
    const shown = await Promise.all(
      [0, 4, 5].map(async (frame) => {
        const png = await videoFrame(join(switching, "out.mp4"), frame);
        const points = [
          [16, 18],
          [48, 18],
          [68, 4],
          [76, 12],
          [76, 30],
        ];
        const pixels = await Promise.all(points.map(([x, y]) => pixel(png, x!, y!)));
        return pixels.map((rgb) => colours[nearest(rgb, colours).index]);
      }),
    );
    // The last: the same file at 1x until frame 5, then at 2x, half the size.
    expect(shown).toEqual([
      [RED, BLUE, BLUE, BLACK, BLUE],
      [RED, BLUE, BLUE, BLACK, BLUE],
      [BLUE, BLUE, BLUE, BLACK, BLACK],
    ]);
  });

  test("a layered content: … !important that takes the swap's frames away on a later frame is a runtime_error at its line", async () => {
    const layered = await fixtureProject("animated-image-layered");
    await mkdir(join(layered, "public"));
    const frames = [
      { rgb: RED, delay: 10 },
      { rgb: LIME, delay: 10 },
    ];
    await writeFile(join(layered, "public/a.gif"), solidGif(8, 8, frames));

    // Reached by seeking through the frames before it, and directly.
    const [sequential, direct] = await Promise.all([
      renderJson(layered),
      reelIn(layered, "frames", ...withWorkers(["--at", "7", "--json"])),
    ]);

    const runtimeError = expect.objectContaining({
      code: "runtime_error",
      file: "src/video.tsx",
      line: 10,
      message: expect.stringContaining("its styles set content"),
    });
    expect(sequential.json.findings).toEqual([runtimeError]);
    expect(JSON.parse(direct.stdout).findings).toEqual([runtimeError]);
  });
});
