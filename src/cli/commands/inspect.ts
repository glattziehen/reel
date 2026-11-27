import { locateModule } from "../../project/config.ts";
import { formatDump, inspectFrame } from "../../snapshot/inspect.ts";
import { defineCommand, parseNumber, UsageError } from "../command.ts";

export const inspect = defineCommand({
  name: "inspect",
  usage: "reel inspect [dir] --at <t> [--json]",
  summary:
    "Describe frame t as text: each visible element's module, selector, text, box and opacity.",
  options: {
    at: { type: "string" },
  },
  maxPositionals: 1,
  async run({ positionals, values }) {
    if (values.at === undefined) throw new UsageError("missing --at <t>: the time to inspect");
    const t = parseNumber("at", values.at, { min: 0 });
    const ref = await locateModule(positionals[0] ?? ".");
    const { dump, groups } = await inspectFrame(ref, t);
    return { json: dump, text: formatDump(dump, groups), findings: dump.findings };
  },
});
