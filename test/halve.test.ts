import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { describe, expect, test } from "vitest";
import { HALVE_JPEG } from "../src/render/halve.ts";

const run = promisify(execFile);

/** The luma of `frames` frames of an FFmpeg source `input`, 128×72 after `filter`. */
async function luma(input: string, filter: string, frames: number): Promise<Buffer[]> {
  const { stdout } = await run(
    "ffmpeg",
    // prettier-ignore
    ["-v", "error", "-f", "lavfi", "-i", input, "-frames:v", String(frames),
      "-vf", `${filter},extractplanes=y`, "-f", "rawvideo", "-"],
    { encoding: "buffer", maxBuffer: 2 ** 26 },
  );
  const size = 128 * 72;
  return Array.from({ length: frames }, (_, i) => stdout.subarray(i * size, (i + 1) * size));
}

describe("halving a 2× capture", () => {
  test("returns every pixel that was enlarged into 2×2 copies, black and white neighbours included", async () => {
    const noise =
      "color=black:s=128x72,format=yuvj420p,geq=lum='255*gt(random(1),0.5)':cb=128:cr=128";

    const [source] = await luma(noise, "null", 1);
    const [halved] = await luma(
      noise,
      `scale=2*iw:2*ih:flags=neighbor,format=yuvj420p,${HALVE_JPEG}`,
      1,
    );

    // The outermost pixels lack a neighbour to cancel.
    const wrong = [...source!.keys()].filter((i) => {
      const [x, y] = [i % 128, Math.floor(i / 128)];
      return x > 0 && x < 127 && y > 0 && y < 71 && source![i] !== halved![i];
    });
    expect(wrong).toEqual([]);
  });

  test("moves a shape by half a pixel for each captured pixel it moves", async () => {
    // A 9×9 square, one captured pixel further right and down on each frame.
    const square =
      "color=black:s=256x144,format=yuvj420p,geq=lum='100+80*between(X-N,60,68)*between(Y-N,40,48)':cb=128:cr=128";

    const frames = await luma(square, HALVE_JPEG, 6);

    const centres = frames.map((frame) => {
      let [sum, x, y] = [0, 0, 0];
      frame.forEach((value, i) => {
        sum += value - 100;
        x += (value - 100) * (i % 128);
        y += (value - 100) * Math.floor(i / 128);
      });
      return [x / sum, y / sum];
    });
    for (let i = 1; i < centres.length; i++) {
      expect(centres[i]![0]! - centres[i - 1]![0]!).toBeCloseTo(0.5, 1);
      expect(centres[i]![1]! - centres[i - 1]![1]!).toBeCloseTo(0.5, 1);
    }
  });
});
