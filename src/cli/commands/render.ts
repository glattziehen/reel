import { extname } from "node:path";
import { progressBar } from "../progress.ts";
import { locateVideos, type Video } from "../../project/config.ts";
import { MAX_FPS, renderVideo } from "../../render/encode.ts";
import { FindingsError } from "../../checks/findings.ts";
import { defineCommand, parseWorkers, perVideo } from "../command.ts";
import { parseNumber, parseRange, UsageError } from "../parse.ts";

const X264_PRESETS = [
  "ultrafast",
  "superfast",
  "veryfast",
  "faster",
  "fast",
  "medium",
  "slow",
  "slower",
  "veryslow",
  "placebo",
];

export const render = defineCommand({
  usage:
    "reel render [--video <name>] [--output <file.mp4|file.mkv>] [--range <a-b>] [--scene <name>] [--workers <n>] [--fps <n>] [--draft | --scale <n> --capture <n>] [--codec h264|av1] [--crf <n>] [--preset <value>] [--json]",
  summary:
    "Encode one video or, without --video, every video. Defaults to render.mp4 or render-<name>.mp4 for src/videos/<name>.tsx. Use --output (-o) to name a single .mp4 or .mkv file. --draft halves resolution for review. --fps changes output rate without changing duration (default: project fps). --scale multiplies output dimensions. --capture controls supersampling (default 2).\nH.264 (default, libx264): --crf 0–51, --preset ultrafast through placebo (18/medium, draft 28/ultrafast).\nAV1 (10-bit libsvtav1): --crf 0–63, --preset 0–13 (32/7, draft 40/10).",
  options: {
    video: { type: "string" },
    output: { type: "string", short: "o" },
    range: { type: "string" },
    scene: { type: "string" },
    workers: { type: "string" },
    fps: { type: "string" },
    draft: { type: "boolean", default: false },
    scale: { type: "string" },
    capture: { type: "string" },
    codec: { type: "string" },
    crf: { type: "string" },
    preset: { type: "string" },
  },
  maxPositionals: 0,
  async run({ values }, json) {
    if (values.draft && (values.scale !== undefined || values.capture !== undefined)) {
      throw new UsageError("--draft cannot be combined with --scale or --capture");
    }
    if (
      values.output !== undefined &&
      ![".mp4", ".mkv"].includes(extname(values.output).toLowerCase())
    ) {
      throw new UsageError(`--output must end in .mp4 or .mkv, got "${values.output}"`);
    }
    const scale = values.scale === undefined ? 1 : parseNumber("scale", values.scale, { min: 1 });
    const capture =
      values.capture === undefined
        ? undefined
        : parseNumber("capture", values.capture, { min: scale });
    const fps =
      values.fps === undefined
        ? undefined
        : parseNumber("fps", values.fps, { integer: true, min: 1 });
    if (fps !== undefined && fps > MAX_FPS) {
      throw new UsageError(`--fps must be at most ${MAX_FPS}, got ${fps}`);
    }
    const codec = values.codec ?? "h264";
    if (codec !== "h264" && codec !== "av1") {
      throw new UsageError(`--codec must be h264 or av1, got "${codec}"`);
    }
    const crf =
      values.crf === undefined
        ? undefined
        : parseNumber("crf", values.crf, { integer: true, min: 0 });
    const maxCrf = codec === "av1" ? 63 : 51;
    if (crf !== undefined && crf > maxCrf) {
      throw new UsageError(`--crf must be at most ${maxCrf} for ${codec}, got ${crf}`);
    }
    const preset = values.preset;
    if (preset !== undefined) {
      if (codec === "av1" && !/^(?:[0-9]|1[0-3])$/.test(preset)) {
        throw new UsageError(`--preset must be an integer from 0 to 13 for av1, got "${preset}"`);
      }
      if (codec === "h264" && !X264_PRESETS.includes(preset)) {
        throw new UsageError(
          `--preset for h264 must be one of ${X264_PRESETS.join(", ")}, got "${preset}"`,
        );
      }
    }
    const { root, videos } = await locateVideos(".", values.video);
    if (videos.length > 1 && (values.output ?? values.range ?? values.scene) !== undefined) {
      throw new UsageError(
        "-o, --range and --scene name the file, frames or a clip of one video; add --video <name>",
      );
    }
    const options = {
      quality: values.draft ? "draft" : "full",
      scale,
      ...(capture === undefined ? {} : { capture }),
      workers: parseWorkers(values.workers),
      ...(values.range === undefined ? {} : { range: parseRange(values.range) }),
      ...(values.scene === undefined ? {} : { scene: values.scene }),
      ...(fps === undefined ? {} : { fps }),
      codec,
      ...(crf === undefined ? {} : { crf }),
      ...(preset === undefined ? {} : { preset }),
    } as const;
    const each = [];
    for (const video of videos) {
      try {
        each.push({ video: video.name, ...(await one(video)) });
      } catch (error) {
        // One video that does not mount leaves the others to render.
        if (!(error instanceof FindingsError) || videos.length === 1) throw error;
        const { findings } = error;
        each.push({ video: video.name, json: { findings }, text: "", findings });
      }
    }
    return each.length === 1 ? each[0]! : perVideo(each);

    async function one(video: Video) {
      const started = performance.now();
      // On stderr, and only on a terminal: stdout keeps the command's result.
      const bar = progressBar(video.name, json ? undefined : process.stderr);
      let result;
      try {
        result = await renderVideo(root, {
          ...options,
          video: video.name,
          output: values.output ?? video.render,
          progress: bar.update,
        });
      } finally {
        bar.clear();
      }
      const wall = (performance.now() - started) / 1000;
      return {
        json: result,
        text: `wrote ${result.path}: ${result.frames} frames at ${result.fps} fps, ${result.seconds} s, rendered in ${wall.toFixed(1)} s (${(result.frames / wall).toFixed(0)} frames/s)`,
        findings: result.findings,
      };
    }
  },
});
