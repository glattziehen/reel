import { checkProject } from "../../checks/check.ts";
import { writeFindings } from "../../checks/findings.ts";
import { locateVideos } from "../../project/config.ts";
import {
  defineCommand,
  parseFrames,
  parseNumber,
  parseRange,
  parseWorkers,
  perVideo,
  UsageError,
} from "../command.ts";

export const check = defineCommand({
  usage:
    "reel check [--video <name>] [--scene <name>] [--range <a-b>] [--at <f,…>] [--samples <per-second>] [--workers <n>] [--json]",
  summary:
    "Check the video, or every video without --video: types, lint, then determinism, layout, contrast and timing on sampled frames. Writes .reel/findings.json (.reel/findings-<name>.json for src/videos/<name>.tsx).",
  options: {
    video: { type: "string" },
    scene: { type: "string" },
    range: { type: "string" },
    at: { type: "string" },
    samples: { type: "string" },
    workers: { type: "string" },
  },
  maxPositionals: 0,
  async run({ values }) {
    if (values.at !== undefined && (values.samples !== undefined || values.range !== undefined)) {
      throw new UsageError(
        "--at gives exact frames; it cannot be combined with --samples or --range",
      );
    }
    const { root, videos } = await locateVideos(".", values.video);
    if (videos.length > 1 && (values.scene ?? values.range ?? values.at) !== undefined) {
      throw new UsageError(
        "--scene, --range and --at name a clip or frames of one video; add --video <name>",
      );
    }
    const results = await checkProject(root, videos, {
      ...(values.scene === undefined ? {} : { scene: values.scene }),
      ...(values.range === undefined ? {} : { range: parseRange(values.range) }),
      ...(values.at === undefined ? {} : { at: parseFrames(values.at) }),
      ...(values.samples === undefined
        ? {}
        : { samples: parseNumber("samples", values.samples, { min: 0 }) }),
      workers: parseWorkers(values.workers),
    });
    const each = await Promise.all(
      results.map(async ({ video, ...result }) => {
        // The preview places the findings in the video; with --scene their frames count from that clip.
        await writeFindings(
          root,
          video.findings,
          values.scene === undefined ? result : { ...result, scene: values.scene },
        );
        // Text is for agents: the findings alone, or one line when there are none.
        const summary =
          result.findings.length === 0
            ? `no findings · ${result.sampled.length} frames sampled`
            : "";
        return { video: video.name, json: result, text: summary, findings: result.findings };
      }),
    );
    return each.length === 1 ? each[0]! : perVideo(each);
  },
});
