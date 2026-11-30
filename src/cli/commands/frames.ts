import { defaultWorkers } from "../../browser/pool.ts";
import { captureFrames } from "../../frames/frames.ts";
import { locateVideo } from "../../project/config.ts";
import { defineCommand, parseFrames, parseNumber, UsageError } from "../command.ts";

export const frames = defineCommand({
  name: "frames",
  usage: "reel frames --at <f,…> [-o <dir>] [--workers <n>] [--json]",
  summary:
    "Write the frames at the given frame numbers: one frame at full size, several as a labelled contact sheet.",
  options: {
    at: { type: "string" },
    output: { type: "string", short: "o" },
    workers: { type: "string" },
  },
  maxPositionals: 0,
  async run({ values }) {
    if (values.at === undefined) throw new UsageError("reel frames needs --at <f,…>");
    const root = await locateVideo(".");
    const result = await captureFrames(root, {
      at: parseFrames(values.at),
      workers:
        values.workers === undefined
          ? defaultWorkers()
          : parseNumber("workers", values.workers, { integer: true, min: 1 }),
      ...(values.output === undefined ? {} : { output: values.output }),
    });
    return { json: result, text: result.sheets.join("\n"), findings: result.findings };
  },
});
