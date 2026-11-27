import { join } from "node:path";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { expect, test } from "vitest";
import { locateModule } from "../src/project/config.ts";
import { renderVideo } from "../src/render/encode.ts";
import { project } from "./reel.ts";

setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;

test("rendering holds a few frames in memory, not every frame of a chunk", async () => {
  const dir = await project({
    "reel.json": JSON.stringify({ width: 640, height: 360, fps: 30, shared: [] }),
    // Noise keeps every PNG large, so retained frames would show.
    "scene.html": '<canvas width="640" height="360"></canvas>',
    "scene.js": `export default { duration: 10, build({ root, random }) {
      const context = root.querySelector("canvas").getContext("2d");
      const image = context.createImageData(640, 360);
      return { seek(t) {
        for (let i = 0; i < image.data.length; i++) image.data[i] = (random() * 256) | 0;
        context.putImageData(image, 0, 0);
      } };
    } };`,
  });
  let peakBytes = 0;
  const sampler = setInterval(() => {
    gc();
    peakBytes = Math.max(peakBytes, process.memoryUsage().arrayBuffers);
  }, 100);

  await renderVideo(await locateModule(dir), {
    output: join(dir, "out.mp4"),
    workers: 1,
    draft: false,
  });
  clearInterval(sampler);

  // 300 noise frames of about 0.9 MB each: holding them all would exceed 250 MiB.
  expect(peakBytes / 2 ** 20).toBeLessThan(48);
});
