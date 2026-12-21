import { inspectFrame } from "../../frames/inspect.ts";
import { inspectRange } from "../../frames/motion.ts";
import { locateVideo } from "../../project/config.ts";
import { defineCommand } from "../command.ts";
import { parseFrame, parseRange, UsageError } from "../parse.ts";

export const inspect = defineCommand({
  usage:
    "reel inspect --at <f> | --range <a-b> [--video <name>] [--scene <name>] [--clip <name>] [--source <file[:line]>] [--json]",
  summary:
    "Describe frames as text: with --at each visible element's clip, source line, tag, box, opacity, paint order and text; with --range how each element's box, opacity and text change over those frames. --clip and --source keep the elements of one clip or file or line.",
  options: {
    video: { type: "string" },
    at: { type: "string" },
    range: { type: "string" },
    scene: { type: "string" },
    clip: { type: "string" },
    source: { type: "string" },
  },
  maxPositionals: 0,
  async run({ values }) {
    if ((values.at === undefined) === (values.range === undefined)) {
      throw new UsageError("reel inspect needs --at <f> or --range <a-b>");
    }
    const narrow = {
      ...(values.scene === undefined ? {} : { scene: values.scene }),
      ...(values.clip === undefined ? {} : { clip: values.clip }),
      ...(values.source === undefined ? {} : { source: values.source }),
    };
    const range = values.range === undefined ? undefined : parseRange(values.range);
    const at = values.at === undefined ? undefined : parseFrame(values.at);
    const { root, video } = await locateVideo(".", values.video);
    if (range !== undefined) {
      const [from, to] = range;
      const { dump, text } = await inspectRange(root, { video: video.name, from, to, ...narrow });
      return { json: dump, text, findings: dump.findings };
    }
    const { dump, text } = await inspectFrame(root, { video: video.name, at: at!, ...narrow });
    return { json: dump, text, findings: dump.findings };
  },
});
