import { progressBar, progressLines } from "../progress.ts";
import { locateVideos, type Video } from "../../project/config.ts";
import { renderVideo } from "../../render/encode.ts";
import {
  CODEC_HELP,
  parseRenderFlags,
  RENDER_FLAG_HELP,
  RENDER_FLAGS,
} from "../../render/options.ts";
import { FindingsError } from "../../checks/findings.ts";
import { defineCommand, parseWorkers, perVideo } from "../command.ts";
import { UsageError } from "../parse.ts";

export const render = defineCommand({
  usage:
    "reel render [--video <name>] [--output <file.mp4|file.mkv>] [--range <a-b>] [--scene <name>] [--workers <n>] [--fps <n>] [--draft | --scale <n> --capture <n>] [--codec h264|av1] [--crf <n>] [--preset <value>] [--json]",
  summary: [
    "Encode one video or, without --video, every video, to render.mp4, or render-<name>.mp4 for src/videos/<name>.tsx.",
    "",
    ...Object.entries({
      "--video": "The video to render; all of them without it.",
      "--workers": "Browsers rendering in parallel; default half the CPUs.",
      ...Object.fromEntries(
        Object.entries(RENDER_FLAG_HELP).map(([name, help]) => [
          name === "output" ? "--output, -o" : `--${name}`,
          help,
        ]),
      ),
    }).map(([flag, help]) => `  ${flag.padEnd(14)}${help}`),
    "",
    CODEC_HELP,
    'With REEL_PROGRESS=json, progress goes to stderr as {"done","total"} lines.',
  ].join("\n"),
  options: { video: { type: "string" }, workers: { type: "string" }, ...RENDER_FLAGS },
  maxPositionals: 0,
  async run({ values }, json) {
    const settings = parseRenderFlags(values);
    const { root, videos } = await locateVideos(".", values.video);
    if (videos.length > 1 && (values.output ?? values.range ?? values.scene) !== undefined) {
      throw new UsageError(
        "-o, --range and --scene name the file, frames or a clip of one video; add --video <name>",
      );
    }
    const options = { ...settings, workers: parseWorkers(values.workers) };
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
      // On stderr: stdout keeps the command's result.
      const bar =
        process.env["REEL_PROGRESS"] === "json"
          ? progressLines(process.stderr)
          : progressBar(video.name, json ? undefined : process.stderr);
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
