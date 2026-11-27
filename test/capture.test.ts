import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { withPool, type Pool } from "../src/browser/pool.ts";
import { locateModule } from "../src/project/config.ts";
import { initProject } from "../src/project/init.ts";
import { chunks, frameSpan } from "../src/render/encode.ts";
import { fixture, pixel, project, solidPng } from "./reel.ts";
import { tempDir } from "./temp.ts";

/** Captures every frame, each worker taking one contiguous chunk, as `reel render` does. */
async function captureAll(pool: Pool): Promise<Buffer[]> {
  const span = frameSpan(pool.duration, pool.fps);
  const perChunk = await pool.map(chunks(span, pool.size), async (session, chunk) => {
    const images: Buffer[] = [];
    for (let frame = chunk.first; frame < chunk.end; frame++) {
      images.push(await session.capture(frame / pool.fps));
    }
    return images;
  });
  return perChunk.flat();
}

/** Captures the module in `dir` at each time in order, in one session. */
async function captureSequence(dir: string, times: number[], scale = 1): Promise<Buffer[]> {
  const ref = await locateModule(dir);
  return withPool(ref, { workers: 1, scale }, (pool) =>
    pool.map([times], async (session, sequence) => {
      const images: Buffer[] = [];
      for (const t of sequence) images.push(await session.capture(t));
      return images;
    }),
  ).then((results) => results[0]!);
}

const blackHost = ":host { display: block; width: 100%; height: 100%; background: #000; }";
const noBuild = "export default { duration: 2, build() {} };";

describe("capture", () => {
  test("1 and 4 workers capture byte-identical PNG frames of the scaffold", async () => {
    const dir = join(await tempDir(), "p");
    await initProject(dir);
    const ref = await locateModule(dir);

    const one = await withPool(ref, { workers: 1, scale: 1 }, captureAll);
    const four = await withPool(ref, { workers: 4, scale: 1 }, captureAll);

    expect(one).toHaveLength(90);
    expect(four).toHaveLength(90);
    const mismatched = one.flatMap((image, frame) => (image.equals(four[frame]!) ? [] : [frame]));
    expect(mismatched).toEqual([]);
    // The scaffold animates: frames across its length differ.
    expect(new Set([0, 15, 45, 89].map((frame) => one[frame]!.toString("base64"))).size).toBe(4);
  });

  test("a module whose build returns its own seek draws the state for each t", async () => {
    const [start, again, later] = await captureSequence(fixture("custom-seek"), [0, 0, 0.5]);

    expect(start!.equals(again!)).toBe(true);
    expect(start!.equals(later!)).toBe(false);
  });

  test("a finished CSS animation shows again after seeking back into it", async () => {
    const dir = await project({
      "scene.html": `<div class="box"></div><style>${blackHost}
        .box { position: absolute; width: 40px; height: 40px; background: lime; animation: slide 1s linear; }
        @keyframes slide { to { transform: translateX(200px); } }</style>`,
      "scene.js": noBuild,
    });

    const [cold, , back] = await captureSequence(dir, [0.5, 1.25, 0.5]);

    expect(back!.equals(cold!)).toBe(true);
  });

  test("CSS animations stand still from the start, before the first seek", async () => {
    // One that had played, seeked onto an iteration boundary on a fresh page,
    // was drawn about 12 ms off under load.
    const dir = await project({
      "scene.html": `<div class="box"></div><style>${blackHost}
        .box { width: 40px; height: 40px; background: lime; animation: spin 1.5s linear infinite; }
        .box::after { content: ""; animation: spin 1s infinite; }
        @keyframes spin { to { transform: rotate(360deg); } }</style>`,
      "scene.js": noBuild,
    });

    const states = await withPool(await locateModule(dir), { workers: 1, scale: 1 }, (pool) =>
      pool.map([pool.modules[0]!.id], async (session, id) => {
        const view = await session.open();
        try {
          return await view.evaluate(
            (mount) =>
              window
                .__reel!.host(mount)!
                .shadowRoot!.getAnimations()
                .map((a) => a.playState),
            id,
          );
        } finally {
          await view.close();
        }
      }),
    );

    expect(states).toEqual([["paused", "paused"]]);
  });

  test("a draft keeps the project's CSS viewport: vw units and width media queries match the full render", async () => {
    const dir = await project({
      "scene.html": `<div class="box"></div><style>${blackHost}
        .box { position: absolute; width: 50vw; height: 20vh; background: red; }
        @media (min-width: 300px) { .box { background: lime; } }</style>`,
      "scene.js": noBuild,
    });

    const [full] = await captureSequence(dir, [0]);
    const [draft] = await captureSequence(dir, [0], 0.5);

    expect(await pixel(full!, 150, 10)).toEqual([0, 255, 0]);
    expect(await pixel(full!, 170, 10)).toEqual([0, 0, 0]);
    expect(await pixel(draft!, 75, 5)).toEqual([0, 255, 0]);
    expect(await pixel(draft!, 85, 5)).toEqual([0, 0, 0]);
  });

  test("an @font-face in a shared stylesheet loads its font relative to the stylesheet", async () => {
    const font = await readFile(fixture("fonts/loma.otf"));
    const files = (family: string) => ({
      "reel.json": JSON.stringify({
        width: 320,
        height: 180,
        fps: 10,
        shared: ["shared/fonts.css"],
      }),
      "shared/fonts.css": "@font-face { font-family: Label; src: url('./label.otf'); }",
      "shared/label.otf": font,
      "scene.html": `<p style="margin: 0; font: 64px ${family}">Wg</p>`,
      "scene.js": noBuild,
    });

    const [withFont] = await captureSequence(await project(files("Label, monospace")), [0]);
    const [fallback] = await captureSequence(await project(files("monospace")), [0]);

    expect(withFont!.equals(fallback!)).toBe(false);
  });

  test("a module's markup and styles load assets relative to its own directory, even one named 'chapter #1'", async () => {
    const dir = await project({
      "scene.html": "<p>the parent</p>",
      "scene.js": noBuild,
      "chapter #1/scene.html": `<img src="red.png"><div class="b"></div><style>${blackHost}
        img, .b { position: absolute; top: 0; width: 20px; height: 20px; }
        img { left: 0; }
        .b { left: 40px; background: url("blue.png"); }</style>`,
      "chapter #1/scene.js": noBuild,
      "chapter #1/red.png": await solidPng([255, 0, 0]),
      "chapter #1/blue.png": await solidPng([0, 0, 255]),
    });

    const [frame] = await captureSequence(join(dir, "chapter #1"), [0]);

    expect(await pixel(frame!, 10, 10)).toEqual([255, 0, 0]);
    expect(await pixel(frame!, 50, 10)).toEqual([0, 0, 255]);
  });

  test("a seek that never settles fails with runtime_error at its time", async () => {
    const dir = await project({
      "scene.html": "<p>hangs</p>",
      "scene.js": `export default { duration: 1, build() {
        return { seek(t) { return t >= 0.5 ? new Promise(() => {}) : undefined; } };
      } };`,
    });
    const ref = await locateModule(dir);

    const capture = withPool(ref, { workers: 1, scale: 1, captureTimeoutMs: 500 }, (pool) =>
      pool.map([0, 0.5], (session, t) => session.capture(t)),
    );

    await expect(capture).rejects.toMatchObject({
      findings: [expect.objectContaining({ code: "runtime_error", time: [0.5, 0.5] })],
    });
  });
});
