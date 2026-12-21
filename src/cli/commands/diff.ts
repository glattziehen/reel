import { diffProject } from "../../diff/diff.ts";
import { locateVideo } from "../../project/config.ts";
import { defineCommand, parseWorkers } from "../command.ts";
import { parseFrames } from "../parse.ts";

export const diff = defineCommand({
  usage: "reel diff [--video <name>] [--base <rev>] [--at <f,…>] [--workers <n>] [--json]",
  summary:
    "Compare the video's frames with a git revision (default HEAD) and report changes outside the clips whose source changed.",
  options: {
    video: { type: "string" },
    base: { type: "string", default: "HEAD" },
    at: { type: "string" },
    workers: { type: "string" },
  },
  maxPositionals: 0,
  async run({ values }) {
    const { root, video } = await locateVideo(".", values.video);
    const started = performance.now();
    const result = await diffProject(root, {
      video,
      base: values.base,
      workers: parseWorkers(values.workers),
      ...(values.at === undefined ? {} : { at: parseFrames(values.at) }),
    });
    const wall = ((performance.now() - started) / 1000).toFixed(1);
    const count = (code: string) =>
      result.findings.filter((finding) => finding.code === code).length;
    const unexpected = count("unexpected_change");
    const expected = count("expected_change");
    const verdict =
      unexpected > 0
        ? `${unexpected} unexpected change${unexpected === 1 ? "" : "s"}, ${expected} expected`
        : expected > 0
          ? `only expected changes (${expected})`
          : "no changes";
    const summary =
      result.rev === undefined
        ? ""
        : `${verdict} against ${result.rev}: ${result.changed} of ${result.sampled.length} sampled frames differ, in ${wall} s`;
    return {
      json: { findings: result.findings, images: result.images },
      text: [
        summary,
        ...result.images.map(
          (image) => `image of finding ${image.finding + 1} at f${image.frame}: ${image.path}`,
        ),
      ]
        .filter((line) => line !== "")
        .join("\n"),
      findings: result.findings,
    };
  },
});
