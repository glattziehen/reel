import { describe, expect, test } from "vitest";
import { withPool, type Pool } from "../src/browser/pool.ts";
import { locateModule } from "../src/project/config.ts";
import { chunks, frameSpan } from "../src/render/encode.ts";
import { initProject } from "../src/project/init.ts";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixture } from "./reel.ts";

/** Captures every frame, each worker taking one contiguous chunk, as `reel render` does. */
async function captureAll(pool: Pool): Promise<Buffer[]> {
  const span = frameSpan(pool.duration, pool.fps);
  const perChunk = await pool.map(chunks(span, pool.size), async (session, chunk) => {
    const images: Buffer[] = [];
    for (let frame = chunk.first; frame < chunk.end; frame++)
      images.push(await session.capture(frame / pool.fps));
    return images;
  });
  return perChunk.flat();
}

describe("capture", () => {
  test("1 and 4 workers capture byte-identical PNG frames of the scaffold", async () => {
    const project = join(await mkdtemp(join(tmpdir(), "reel-test-")), "p");
    await initProject(project);
    const ref = await locateModule(project);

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
    const ref = await locateModule(fixture("custom-seek"));

    const [start, again, later] = await withPool(ref, { workers: 1, scale: 1 }, (pool) =>
      pool.map([0, 0, 0.5], (session, t) => session.capture(t)),
    );

    expect(start!.equals(again!)).toBe(true);
    expect(start!.equals(later!)).toBe(false);
  });
});
