import { checkProject } from "../../checks/check.ts";
import { countFindings, formatFindings, hasErrors, writeFindings } from "../../checks/findings.ts";
import { locateVideos } from "../../project/config.ts";
import { defineCommand, parseWorkers, perVideo } from "../command.ts";
import { parseFrames, parseNumber, parseRange, UsageError } from "../parse.ts";

export const check = defineCommand({
  usage:
    "reel check [--video <name>] [--scene <name>] [--range <a-b>] [--at <f,…>] [--samples <per-second>] [--workers <n>] [--json]",
  summary:
    "Check the video, or every video without --video: types, lint, then determinism, layout and timing on sampled frames. Writes .reel/findings.json (.reel/findings-<name>.json for src/videos/<name>.tsx).",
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
        const summary = `${countFindings(result.findings)} · ${result.sampled.length} frames sampled`;
        const scene = values.scene;
        const lines = formatFindings(result.findings, (f) => {
          if (!f.frames || !f.rect || (scene !== undefined && !/^[\w.-]+$/.test(scene))) return "";
          const { x, y, w, h } = f.rect;
          if (w < 1 || h < 1 || x + w <= 0 || y + h <= 0) return "";
          const scope =
            (videos.length > 1 || values.video !== undefined ? " --video " + video.name : "") +
            (scene === undefined ? "" : " --scene " + scene);
          return (
            "\n  npm run -s reel -- frames" +
            scope +
            " --at " +
            f.frames[0] +
            " --crop " +
            [x, y, w, h].join(",")
          );
        });
        return {
          video: video.name,
          json: result,
          text: [summary, ...lines].join("\n"),
          findings: [],
          failed: hasErrors(result.findings),
        };
      }),
    );
    return each.length === 1 ? each[0]! : perVideo(each);
  },
});
