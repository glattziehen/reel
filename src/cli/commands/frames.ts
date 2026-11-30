import { defaultWorkers } from "../../browser/pool.ts";
import { captureFrames } from "../../frames/frames.ts";
import { locateVideo } from "../../project/config.ts";
import { defineCommand, parseFrames, parseNumber, parseRange, UsageError } from "../command.ts";

/** Frames `--range` shows without `--count`. */
const RANGE_COUNT = 8;

export const frames = defineCommand({
  name: "frames",
  usage:
    "reel frames [--at <f,…>] [--range <a-b> [--count <n>]] [--cuts] [--scene <name>] [-o <dir>] [--workers <n>] [--json]",
  summary:
    "Write labelled contact sheets: with no flag every named clip early, middle and late; --at those frames (one at full size); --range a spread; --cuts a strip across every cut.",
  options: {
    at: { type: "string" },
    range: { type: "string" },
    count: { type: "string" },
    cuts: { type: "boolean", default: false },
    scene: { type: "string" },
    output: { type: "string", short: "o" },
    workers: { type: "string" },
  },
  maxPositionals: 0,
  async run({ values }) {
    if (values.count !== undefined && values.range === undefined) {
      throw new UsageError("--count needs --range <a-b>");
    }
    const range = values.range === undefined ? undefined : parseRange(values.range);
    const root = await locateVideo(".");
    const result = await captureFrames(root, {
      ...(values.at === undefined ? {} : { at: parseFrames(values.at) }),
      ...(range === undefined
        ? {}
        : {
            range: {
              from: range[0],
              to: range[1],
              count:
                values.count === undefined
                  ? RANGE_COUNT
                  : parseNumber("count", values.count, { integer: true, min: 1 }),
            },
          }),
      cuts: values.cuts,
      ...(values.scene === undefined ? {} : { scene: values.scene }),
      workers:
        values.workers === undefined
          ? defaultWorkers()
          : parseNumber("workers", values.workers, { integer: true, min: 1 }),
      ...(values.output === undefined ? {} : { output: values.output }),
    });
    return { json: result, text: result.sheets.join("\n"), findings: result.findings };
  },
});
