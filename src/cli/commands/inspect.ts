import { inspectFrame } from "../../frames/inspect.ts";
import { locateVideo } from "../../project/config.ts";
import { defineCommand, parseNumber, UsageError } from "../command.ts";

export const inspect = defineCommand({
  name: "inspect",
  usage: "reel inspect --at <f> [--scene <name>] [--json]",
  summary:
    "Describe one frame as text: each visible element's clip, source line, tag, box, opacity, paint order and text.",
  options: {
    at: { type: "string" },
    scene: { type: "string" },
  },
  maxPositionals: 0,
  async run({ values }) {
    if (values.at === undefined) throw new UsageError("reel inspect needs --at <f>");
    const at = parseNumber("at", values.at, { integer: true, min: 0 });
    const root = await locateVideo(".");
    const { dump, text } = await inspectFrame(root, {
      at,
      ...(values.scene === undefined ? {} : { scene: values.scene }),
    });
    return { json: dump, text, findings: dump.findings };
  },
});
