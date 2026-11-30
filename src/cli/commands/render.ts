import { defaultWorkers } from "../../browser/pool.ts";
import { locateVideo } from "../../project/config.ts";
import { MAX_FPS, renderVideo } from "../../render/encode.ts";
import { defineCommand, parseNumber, parseRange, UsageError } from "../command.ts";

export const render = defineCommand({
  name: "render",
  usage:
    "reel render [-o <file>] [--range <a-b>] [--scene <name>] [--workers <n>] [--fps <n>] [--draft | --supersample] [--crf <n>] [--preset <name>] [--json]",
  summary: "Encode the project's video to an MP4.",
  options: {
    output: { type: "string", short: "o", default: "render.mp4" },
    range: { type: "string" },
    scene: { type: "string" },
    workers: { type: "string" },
    fps: { type: "string" },
    draft: { type: "boolean", default: false },
    supersample: { type: "boolean", default: false },
    crf: { type: "string" },
    preset: { type: "string" },
  },
  maxPositionals: 0,
  async run({ values }) {
    if (values.draft && values.supersample) {
      throw new UsageError("--draft and --supersample cannot be combined");
    }
    const fps =
      values.fps === undefined
        ? undefined
        : parseNumber("fps", values.fps, { integer: true, min: 1 });
    if (fps !== undefined && fps > MAX_FPS) {
      throw new UsageError(`--fps must be at most ${MAX_FPS}, got ${fps}`);
    }
    const root = await locateVideo(".");
    const started = performance.now();
    const result = await renderVideo(root, {
      output: values.output,
      quality: values.draft ? "draft" : values.supersample ? "supersample" : "full",
      workers:
        values.workers === undefined
          ? defaultWorkers()
          : parseNumber("workers", values.workers, { integer: true, min: 1 }),
      ...(values.range === undefined ? {} : { range: parseRange(values.range) }),
      ...(values.scene === undefined ? {} : { scene: values.scene }),
      ...(fps === undefined ? {} : { fps }),
      ...(values.crf === undefined
        ? {}
        : { crf: parseNumber("crf", values.crf, { integer: true, min: 0 }) }),
      ...(values.preset === undefined ? {} : { preset: values.preset }),
    });
    const wall = (performance.now() - started) / 1000;
    return {
      json: result,
      text: `wrote ${result.path}: ${result.frames} frames at ${result.fps} fps, ${result.seconds} s, rendered in ${wall.toFixed(1)} s (${(result.frames / wall).toFixed(0)} frames/s)`,
      findings: result.findings,
    };
  },
});
